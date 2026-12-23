/**
 * Familienbereich (/familie/): Schlüssel und Verschlüsselung. Reine Funktionen mit WebCrypto, gleich im Browser und in
 * Node (scripts/familie.mjs).
 *
 * Schlüssel: 16 Zufallsbytes, base64url ohne Padding (22 Zeichen), direkt als AES-GCM-128-Schlüssel.
 * Jede Datei: IV (12 zufällige Bytes, je Datei neu) + Geheimtext mit Prüfsumme.
 */

export type Bytes = Uint8Array<ArrayBuffer>;

export interface Photo {
  thumb: string;
  full: string;
  w: number;
  h: number;
  caption?: string;
  /** Video: verschlüsselte MP4-Datei; thumb und full sind dann das Standbild */
  video?: string;
  /** Sekunden */
  duration?: number;
  /** Video mit Ton */
  audio?: boolean;
}
export interface Post {
  id: string;
  /** JJJJ-MM-TT */
  date: string;
  place?: string;
  title?: string;
  text: string;
  photos: Photo[];
}
export interface Index {
  v: 1;
  posts: Post[];
}

/** Ordner im Repo bzw. auf der Website */
export const DATA_DIR = 'familie-daten';

const IV_BYTES = 12;

const base64url = (bytes: Bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const generateKeyString = () => base64url(crypto.getRandomValues(new Uint8Array(16)));

/** 22 Zeichen base64url → 16 Bytes; alles andere → null */
export function parseKey(text: string): Bytes | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(text)) return null;
  const bin = atob(`${text.replace(/-/g, '+').replace(/_/g, '/')}==`);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** „#<Schlüssel>“ (ansehen) oder „#<Schlüssel>/neu“ (hochladen) */
export function parseHash(hash: string): { key: string; upload: boolean } | null {
  const m = hash.match(/^#([A-Za-z0-9_-]{22})(\/neu)?\/?$/);
  return m ? { key: m[1]!, upload: Boolean(m[2]) } : null;
}

export async function importKey(text: string): Promise<CryptoKey> {
  const raw = parseKey(text);
  if (!raw) throw new Error('Kein gültiger Schlüssel');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encrypt(key: CryptoKey, data: Bytes): Promise<Bytes> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  const out = new Uint8Array(IV_BYTES + sealed.length);
  out.set(iv);
  out.set(sealed, IV_BYTES);
  return out;
}

export async function decrypt(key: CryptoKey, data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, IV_BYTES) }, key, data.slice(IV_BYTES)));
}

/** Alle Dateien eines Fotos bzw. Videos */
export const photoFiles = (p: Photo) => [p.thumb, p.full, ...(p.video ? [p.video] : [])];

export const encryptIndex = (key: CryptoKey, index: Index) => encrypt(key, new TextEncoder().encode(JSON.stringify(index)));

/** Wirft bei falschem Schlüssel, beschädigter Datei oder unbekanntem Aufbau */
export async function decryptIndex(key: CryptoKey, data: Bytes): Promise<Index> {
  const index = JSON.parse(new TextDecoder().decode(await decrypt(key, data))) as Index;
  if (index?.v !== 1 || !Array.isArray(index.posts)) throw new Error('Unbekannter Aufbau');
  return index;
}

/** 32 zufällige Hex-Zeichen (Dateinamen, Beitrags-Kennung) */
export const randomName = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
