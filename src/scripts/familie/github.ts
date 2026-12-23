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

async function call(token: string, path: string, init: RequestInit = {}, accept = 'application/vnd.github+json') {
  let res: Response;
  try {
    res = await window.fetch(`${API}${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: accept,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw gitFail('network');
  }
  if (res.ok) return res;
  if (res.status === 401 || res.status === 403) throw gitFail('auth', res.status);
  if (res.status === 409 || res.status === 422) throw gitFail('conflict', res.status);
  throw gitFail('other', res.status);
}
const json = async <T>(token: string, path: string, init?: RequestInit) => (await call(token, path, init)).json() as Promise<T>;
const send = <T>(token: string, path: string, body: unknown, method = 'POST') =>
  json<T>(token, path, { method, body: JSON.stringify(body) });

/** In Stücken, damit große Dateien den Aufrufstapel nicht sprengen */
function toBase64(bytes: Bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const uploadBlob = async (token: string, data: Bytes) =>
  (await send<{ sha: string }>(token, '/git/blobs', { content: toBase64(data), encoding: 'base64' })).sha;

async function readBytes(token: string, name: string, ref: string): Promise<Bytes> {
  const res = await call(token, `/contents/${DIR}/${name}.bin?ref=${ref}`, {}, 'application/vnd.github.raw+json');
  return new Uint8Array(await res.arrayBuffer());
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
