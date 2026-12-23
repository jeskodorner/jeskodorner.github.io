/**
 * Gestalten-Editor: Speichern über die GitHub-API (Contents-API). Der Schlüssel liegt nur im localStorage dieses
 * Browsers und wird ausschließlich an api.github.com geschickt.
 */

const REPO = 'jeskodorner/jeskodorner.github.io';
const KEY = 'jd-gestalten-schluessel';

export const getToken = (): string => {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
};
export const setToken = (t: string) => {
  try {
    localStorage.setItem(KEY, t.trim());
  } catch {
    /* ohne Speicher: Schlüssel gilt nur bis zum Neuladen nicht – dann erneut eingeben */
  }
};
export const clearToken = () => {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nichts zu tun */
  }
};

export type Fail = { ok: false; kind: 'auth' | 'conflict' | 'network' | 'other'; status?: number };
export type Result<T> = { ok: true; value: T } | Fail;

const fileUrl = (folder: string) => `https://api.github.com/repos/${REPO}/contents/src/data/layouts/${encodeURIComponent(folder)}.json`;

const headers = (token: string, json = false): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  ...(json ? { 'Content-Type': 'application/json' } : {}),
});

const toBase64 = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromBase64 = (b64: string) => {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

const fail = (status: number): Fail => {
  if (status === 401 || status === 403) return { ok: false, kind: 'auth', status };
  if (status === 409 || status === 422) return { ok: false, kind: 'conflict', status };
  return { ok: false, kind: 'other', status };
};

async function call(url: string, init: RequestInit): Promise<Response | Fail> {
  try {
    return await window.fetch(url, init);
  } catch {
    return { ok: false, kind: 'network' };
  }
}
const isFail = (r: Response | Fail): r is Fail => !(r instanceof Response) && 'kind' in r;

/** Datei lesen: null = gibt es (noch) nicht */
export async function readFile(folder: string, token: string): Promise<Result<{ sha: string; text: string } | null>> {
  const r = await call(`${fileUrl(folder)}?ref=main&_=${Date.now()}`, { method: 'GET', headers: headers(token), cache: 'no-store' });
  if (isFail(r)) return r;
  if (r.status === 404) return { ok: true, value: null };
  if (!r.ok) return fail(r.status);
  try {
    const j = (await r.json()) as { sha: string; content?: string };
    return { ok: true, value: { sha: j.sha, text: j.content ? fromBase64(j.content) : '' } };
  } catch {
    return { ok: false, kind: 'other' };
  }
}

/** Layout speichern (neu anlegen oder ersetzen) */
export async function writeFile(
  folder: string,
  albumTitle: string,
  text: string,
  token: string,
  /** Bekannte aktuelle sha (gemerkt nach dem letzten Speichern): GitHub liefert nach einem PUT eine Weile den alten Stand */
  knownSha?: string | null,
  /** Darf der Stand auf GitHub ersetzt werden? (nur ohne bekannte sha gefragt – mit ihr merkt GitHub Abweichungen selbst) */
  mayReplace?: (text: string | null) => Promise<boolean>,
): Promise<Result<{ sha: string | null }>> {
  const cur = await readFile(folder, token);
  if (!cur.ok) return cur;
  if (knownSha === undefined && mayReplace && !(await mayReplace(cur.value?.text ?? null))) return { ok: false, kind: 'conflict' };
  const sha = knownSha !== undefined ? knownSha : (cur.value?.sha ?? null);
  const body: Record<string, string> = {
    message: `Layout im Editor: ${albumTitle}`,
    content: toBase64(text),
    branch: 'main',
  };
  if (sha) body.sha = sha;
  const r = await call(fileUrl(folder), { method: 'PUT', headers: headers(token, true), body: JSON.stringify(body) });
  if (isFail(r)) return r;
  if (r.status === 200 || r.status === 201) {
    let newSha: string | null = null;
    try {
      newSha = ((await r.json()) as { content?: { sha?: string } }).content?.sha ?? null;
    } catch {
      /* Antwort ohne Inhalt: sha unbekannt */
    }
    return { ok: true, value: { sha: newSha } };
  }
  return fail(r.status);
}

/** Layout löschen („wieder automatisch“); 'nichts' = es gab keine Datei */
export async function removeFile(
  folder: string,
  albumTitle: string,
  token: string,
  /** Bekannte aktuelle sha (siehe writeFile); null = bekanntermaßen gelöscht */
  knownSha?: string | null,
): Promise<Result<'geloescht' | 'nichts'>> {
  const cur = await readFile(folder, token);
  if (!cur.ok) return cur;
  const sha = knownSha !== undefined ? knownSha : (cur.value?.sha ?? null);
  if (!sha) return { ok: true, value: 'nichts' };
  const body = { message: `Layout im Editor zurückgesetzt: ${albumTitle}`, sha, branch: 'main' };
  const r = await call(fileUrl(folder), { method: 'DELETE', headers: headers(token, true), body: JSON.stringify(body) });
  if (isFail(r)) return r;
  if (r.ok) return { ok: true, value: 'geloescht' };
  return fail(r.status);
}

export function failText(f: Fail): string {
  switch (f.kind) {
    case 'auth':
      return 'Der Schlüssel ist ungültig oder darf nicht schreiben. Bitte unter „GitHub-Schlüssel“ einen neuen eintragen (Berechtigung „Contents: Read and write“).';
    case 'conflict':
      return 'Die Datei wurde zwischenzeitlich anderswo geändert. Bitte diese Seite neu laden und noch einmal speichern.';
    case 'network':
      return 'Keine Verbindung zu GitHub. Bitte Internet prüfen und noch einmal versuchen.';
    default:
      return `GitHub hat nicht geantwortet wie erwartet${f.status ? ` (Fehler ${f.status})` : ''}. Bitte später noch einmal versuchen.`;
  }
}
