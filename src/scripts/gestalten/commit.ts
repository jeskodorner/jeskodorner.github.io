/**
 * Gestalten-Editor: mehrere Dateien in EINEM Commit auf main speichern (Git Data API: Blobs, Tree, Commit, Ref). Hat sich
 * main inzwischen bewegt, wird alles auf dem neuen Stand neu aufgesetzt – nie mit force. Der Schlüssel geht nur an
 * api.github.com.
 */
import { failText, type Fail } from './github.ts';

const API = 'https://api.github.com/repos/jeskodorner/jeskodorner.github.io';
const TRIES = 3;

/** Fehler mit fertigem Satz für die Seite */
export class SaveError extends Error {
  readonly kind: Fail['kind'] | 'stop';
  readonly status?: number;
  constructor(message: string, kind: Fail['kind'] | 'stop' = 'stop', status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}
const gitFail = (kind: Fail['kind'], status?: number) => new SaveError(failText({ ok: false, kind, status }), kind, status);

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export function connect(token: string, signal?: AbortSignal) {
  async function call(path: string, init: RequestInit = {}, accept = 'application/vnd.github+json') {
    let res: Response;
    try {
      res = await window.fetch(`${API}${path}`, {
        ...init,
        signal,
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: accept,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw gitFail('network');
    }
    if (res.ok) return res;
    if (res.status === 401 || res.status === 403) throw gitFail('auth', res.status);
    if (res.status === 409 || res.status === 422) throw gitFail('conflict', res.status);
    throw gitFail('other', res.status);
  }
  const json = async <T>(path: string, init?: RequestInit) => (await call(path, init)).json() as Promise<T>;
  const send = <T>(path: string, body: unknown, method = 'POST') => json<T>(path, { method, body: JSON.stringify(body) });
  const missing = (err: unknown) => {
    if (err instanceof SaveError && err.status === 404) return true;
    throw err;
  };

  return {
    head: async () => (await json<{ object: { sha: string } }>('/git/ref/heads/main')).object.sha,
    /** Text einer Datei im Stand `ref`; null = gibt es nicht */
    async read(path: string, ref = 'main'): Promise<string | null> {
      try {
        return await (await call(`/contents/${encodePath(path)}?ref=${ref}`, {}, 'application/vnd.github.raw+json')).text();
      } catch (err) {
        missing(err);
        return null;
      }
    },
    /** Namen (Dateien und Ordner) in einem Ordner; [] = gibt es nicht */
    async list(path: string, ref = 'main'): Promise<{ name: string; type: string }[]> {
      try {
        const found = await json<{ name: string; type: string }[]>(`/contents/${encodePath(path)}?ref=${ref}`);
        return Array.isArray(found) ? found : [];
      } catch (err) {
        missing(err);
        return [];
      }
    },
    /** Datei als Blob hochladen → sha */
    async blob(data: Blob | string): Promise<string> {
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(await data.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return (await send<{ sha: string }>('/git/blobs', { content: btoa(bin), encoding: 'base64' })).sha;
    },
    /**
     * `build` liest den Stand `head` und nennt die Änderungen (sha = hochgeladener Blob, text = Textdatei, sha null =
     * löschen, nur für vorhandene Dateien). Bewegt sich main währenddessen, läuft `build` noch einmal.
     */
    async commit(message: string, build: (head: string) => Promise<Entry[]>, onWrite?: () => void): Promise<string> {
      for (let attempt = 1; ; attempt++) {
        const head = await this.head();
        const base = (await json<{ tree: { sha: string } }>(`/git/commits/${head}`)).tree.sha;
        const entries = await build(head);
        try {
          const tree: { path: string; mode: string; type: string; sha: string | null }[] = [];
          for (const e of entries) {
            tree.push({ path: e.path, mode: '100644', type: 'blob', sha: 'text' in e ? await this.blob(e.text) : e.sha });
          }
          const made = await send<{ sha: string }>('/git/trees', { base_tree: base, tree });
          const commit = await send<{ sha: string }>('/git/commits', { message, tree: made.sha, parents: [head] });
          onWrite?.();
          await send('/git/refs/heads/main', { sha: commit.sha, force: false }, 'PATCH');
          return commit.sha;
        } catch (err) {
          if (!(err instanceof SaveError && err.kind === 'conflict') || attempt >= TRIES) throw err;
        }
      }
    },
  };
}
export type Entry = { path: string } & ({ sha: string | null } | { text: string });
export type Repo = ReturnType<typeof connect>;
