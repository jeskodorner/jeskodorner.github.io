/**
 * Familienbereich: Lesen und Schreiben über die GitHub-API (Git Data API). Jede Änderung ist EIN Commit auf main.
 * Der GitHub-Schlüssel kommt aus demselben Speicher wie beim Layout-Editor und geht nur an api.github.com.
 */
import { de } from '../../i18n/de';
import { DATA_DIR, decrypt, decryptIndex, encryptIndex, type Bytes, type Index } from '../../lib/familie-krypto';
import { failText, type Fail } from '../gestalten/github';

const API = 'https://api.github.com/repos/jeskodorner/jeskodorner.github.io';
const DIR = `public/${DATA_DIR}`;
const TRIES = 3;

/** Fehler mit fertigem Satz für die Seite */
export class GitError extends Error {
  constructor(
    message: string,
    readonly kind: Fail['kind'] | 'stop' = 'stop',
    readonly status?: number,
  ) {
    super(message);
  }
}
const gitFail = (kind: Fail['kind'], status?: number) => new GitError(failText({ ok: false, kind, status }), kind, status);

const headers = (token: string, body: boolean, accept = 'application/vnd.github+json'): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
  Accept: accept,
  'X-GitHub-Api-Version': '2022-11-28',
  ...(body ? { 'Content-Type': 'application/json' } : {}),
});

const statusFail = (status: number) =>
  gitFail(status === 401 || status === 403 ? 'auth' : status === 409 || status === 422 ? 'conflict' : 'other', status);

async function call(token: string, path: string, init: RequestInit = {}, accept?: string) {
  let res: Response;
  try {
    res = await window.fetch(`${API}${path}`, {
      ...init,
      cache: 'no-store',
      headers: headers(token, Boolean(init.body), accept),
    });
  } catch {
    init.signal?.throwIfAborted();
    throw gitFail('network');
  }
  if (res.ok) return res;
  throw statusFail(res.status);
}
const json = async <T>(token: string, path: string, init?: RequestInit) => (await call(token, path, init)).json() as Promise<T>;
const send = <T>(token: string, path: string, body: unknown, method = 'POST') =>
  json<T>(token, path, { method, body: JSON.stringify(body) });

/**
 * Anfrage-Körper für einen Blob als Blob aus Base64-Stücken: So steht eine große Datei nicht zusätzlich als eine riesige
 * Zeichenkette im Speicher. Stücklänge durch 3 teilbar, damit kein Füllzeichen in der Mitte landet.
 */
function blobBody(bytes: Bytes) {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x6000) parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))));
  return new Blob(['{"encoding":"base64","content":"', ...parts, '"}'], { type: 'application/json' });
}

export interface UploadOptions {
  /** 0 bis 1; nur dann wird mit XMLHttpRequest hochgeladen (fetch meldet keinen Fortschritt) */
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

function sendWithProgress(token: string, body: Blob, { onProgress, signal }: UploadOptions) {
  return new Promise<{ sha: string }>((resolve, reject) => {
    signal?.throwIfAborted();
    const req = new XMLHttpRequest();
    const cancel = () => req.abort();
    const done = () => signal?.removeEventListener('abort', cancel);
    req.open('POST', `${API}/git/blobs`);
    for (const [name, value] of Object.entries(headers(token, true))) req.setRequestHeader(name, value);
    req.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    req.onload = () => {
      done();
      if (req.status < 200 || req.status > 299) return reject(statusFail(req.status));
      try {
        resolve(JSON.parse(req.responseText) as { sha: string });
      } catch {
        reject(gitFail('other', req.status));
      }
    };
    req.onerror = () => (done(), reject(gitFail('network')));
    req.onabort = () => (done(), reject(signal?.reason ?? gitFail('network')));
    signal?.addEventListener('abort', cancel);
    req.send(body);
  });
}

export async function uploadBlob(token: string, data: Bytes, options: UploadOptions = {}) {
  const body = blobBody(data);
  if (options.onProgress) return (await sendWithProgress(token, body, options)).sha;
  return (await json<{ sha: string }>(token, '/git/blobs', { method: 'POST', body, signal: options.signal })).sha;
}

/**
 * Immer über /git/blobs lesen: /contents liefert kleine Binärdateien als Text umgewandelt und damit beschädigt,
 * auch als Base64 (gemessen 23.12.2026: 75 statt 46 Bytes). Von dort kommt deshalb nur die Kennung (sha).
 */
async function readBytes(token: string, name: string, ref: string): Promise<Bytes> {
  const { sha } = await json<{ sha: string }>(token, `/contents/${DIR}/${name}.bin?ref=${ref}`);
  const { content } = await json<{ content: string }>(token, `/git/blobs/${sha}`);
  return Uint8Array.from(atob(content.replace(/\s/g, '')), (c) => c.charCodeAt(0));
}

/** Ein Bild (entschlüsselt) direkt aus dem Repo – für die Liste beim Hochladen */
export const readPhoto = async (token: string, key: CryptoKey, name: string) => decrypt(key, await readBytes(token, name, 'main'));

/** Neuester Stand: Commit, Baum und Index. Lässt sich der Index nicht öffnen, wird nie geschrieben. */
export async function readState(token: string, key: CryptoKey) {
  const head = (await json<{ object: { sha: string } }>(token, '/git/ref/heads/main')).object.sha;
  const tree = (await json<{ tree: { sha: string } }>(token, `/git/commits/${head}`)).tree.sha;
  let data: Bytes;
  try {
    data = await readBytes(token, 'index', head);
  } catch (err) {
    // 404: Der Familienbereich ist noch nicht auf GitHub. Hier wird bewusst nichts neu angelegt.
    if (err instanceof GitError && err.status === 404) throw new GitError(de.familie.notOnline);
    throw err;
  }
  let index: Index;
  try {
    index = await decryptIndex(key, data);
  } catch {
    throw new GitError(de.familie.wrongIndex);
  }
  return { head, tree, index };
}

export interface Change {
  index: Index;
  /** neue Dateien (schon hochgeladene Blobs) */
  add: { name: string; sha: string }[];
  /** zu löschende Dateinamen */
  remove: string[];
}

/** Änderung auf den frisch gelesenen Index anwenden und als einen Commit speichern; bewegt sich main, noch einmal */
export async function commit(token: string, key: CryptoKey, change: (index: Index) => Change): Promise<Index> {
  for (let attempt = 1; ; attempt++) {
    const state = await readState(token, key);
    const { index, add, remove } = change(state.index);
    const entry = (name: string, sha: string | null) => ({ path: `${DIR}/${name}.bin`, mode: '100644', type: 'blob', sha });
    try {
      const tree = await send<{ sha: string }>(token, '/git/trees', {
        base_tree: state.tree,
        tree: [
          entry('index', await uploadBlob(token, await encryptIndex(key, index))),
          ...add.map((a) => entry(a.name, a.sha)),
          ...remove.map((name) => entry(name, null)),
        ],
      });
      const made = await send<{ sha: string }>(token, '/git/commits', {
        message: 'Familie aktualisiert',
        tree: tree.sha,
        parents: [state.head],
      });
      await send(token, '/git/refs/heads/main', { sha: made.sha, force: false }, 'PATCH');
      return index;
    } catch (err) {
      if (!(err instanceof GitError && err.kind === 'conflict') || attempt >= TRIES) throw err;
    }
  }
}
