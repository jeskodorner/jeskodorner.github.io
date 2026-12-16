/**
 * Gestalten-Editor: reine Rechenlogik (keine Anzeige) – Kacheln, Überlappung, freie Plätze, „Vorschlag“,
 * Handy-Reihenfolge und das Speicherformat (src/data/layouts/<ordner>.json, siehe Vorgabe layout-spec).
 */

export const COLS = 12;
/** Abstand zwischen Zellen im Verhältnis zur Zellbreite (am Computer ca. 16 px bei ca. 89 px Zelle) */
export const GAP_RATIO = 0.18;

export interface Foto {
  bild: string;
  thumb: string;
  gross: string;
  ratio: number;
  /** Nur bei den Karten von Archiv und Film (dort ist `bild` die Kennung: Ordner des Albums bzw. id des Films) */
  titel?: string;
  /** Zeile unter dem Titel (Archiv: Monat und Jahr, Film: Hinweise) */
  sub?: string;
  /** Film: Kurztext */
  text?: string;
  /** Archiv: Dateiname des normalen Titelbilds */
  cover?: string;
  /** Standard-Ausschnitt der Karte in Prozent */
  focus?: [number, number];
}

/** Seite mit Karten statt Fotos */
export type PageKind = 'archiv' | 'film';

interface Pos {
  x: number;
  y: number;
  b: number;
  h: number;
}
export interface BildKachel extends Pos {
  id: number;
  bild: string;
  fokus?: [number, number];
  /** Archiv: anderes Titelbild des Albums (Dateiname) statt des normalen */
  titelbild?: string;
}
export interface KreiselKachel extends Pos {
  id: number;
  kreisel: string[];
}
export type Kachel = BildKachel | KreiselKachel;
export const isKreisel = (k: Kachel): k is KreiselKachel => 'kreisel' in k;

export const clone = (t: Kachel[]): Kachel[] => t.map((k) => (isKreisel(k) ? { ...k, kreisel: [...k.kreisel] } : { ...k, fokus: k.fokus ? ([...k.fokus] as [number, number]) : undefined }));

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const overlap = (a: Pos, b: Pos) => a.x < b.x + b.b && b.x < a.x + a.b && a.y < b.y + b.h && b.y < a.y + a.h;

export const collides = (tiles: Kachel[], r: Pos, ignoreId?: number) => tiles.some((t) => t.id !== ignoreId && overlap(t, r));

/** Ids aller Kacheln, die sich mit einer anderen überlappen */
export function overlapping(tiles: Kachel[]): Set<number> {
  const s = new Set<number>();
  for (let i = 0; i < tiles.length; i++)
    for (let j = i + 1; j < tiles.length; j++)
      if (overlap(tiles[i]!, tiles[j]!)) {
        s.add(tiles[i]!.id);
        s.add(tiles[j]!.id);
      }
  return s;
}

export const bottomOf = (tiles: Kachel[]) => tiles.reduce((m, t) => Math.max(m, t.y + t.h - 1), 0);

/** Startgröße einer neuen Kachel nach Seitenverhältnis (Breite ÷ Höhe des Fotos) */
export function startSize(ratio: number): [number, number] {
  if (ratio < 0.85) return [4, 6];
  if (ratio > 1.15) return [6, 4];
  return [4, 4];
}

/** Größte Größe ab der Startgröße abwärts (gleiches Seitenverhältnis, mindestens 2 × 2), die an dieser Stelle passt */
export function fitSize(tiles: Kachel[], x: number, y: number, b: number, h: number): { b: number; h: number } | null {
  for (let s = 0; b - s >= 2; s++) {
    const bb = b - s;
    const hh = Math.max(2, Math.round((bb * h) / b));
    if (x + bb - 1 <= COLS && !collides(tiles, { x, y, b: bb, h: hh })) return { b: bb, h: hh };
  }
  return null;
}

/** Erster freier Platz in Leserichtung (oben links zuerst) */
export function firstFree(tiles: Kachel[], b: number, h: number): { x: number; y: number } {
  const last = bottomOf(tiles) + 1;
  for (let y = 1; y <= last; y++)
    for (let x = 1; x <= COLS - b + 1; x++) if (!collides(tiles, { x, y, b, h })) return { x, y };
  return { x: 1, y: last + 1 };
}

/** Freier Platz, der dem Wunschplatz am nächsten liegt */
export function nearestFree(tiles: Kachel[], b: number, h: number, wx: number, wy: number): { x: number; y: number } {
  const last = bottomOf(tiles) + 1;
  let best: { x: number; y: number } | undefined;
  let bestD = Infinity;
  for (let y = 1; y <= Math.max(last, wy); y++)
    for (let x = 1; x <= COLS - b + 1; x++) {
      if (collides(tiles, { x, y, b, h })) continue;
      const d = (x - wx) ** 2 + (y - wy) ** 2;
      if (d < bestD) {
        bestD = d;
        best = { x, y };
      }
    }
  return best ?? { x: 1, y: last + 1 };
}

export const sortTiles = <T extends Pos>(tiles: T[]) => [...tiles].sort((a, b) => a.y - b.y || a.x - b.x);

/** Handy-Regel (unter 700 px): Reihenfolge y, x; breite Kacheln (b ≥ 6) und Kreisel allein, schmale paarweise */
export function mobileRows(tiles: Kachel[]): Kachel[][] {
  const s = sortTiles(tiles);
  const rows: Kachel[][] = [];
  const narrow = (t: Kachel) => !isKreisel(t) && t.b < 6;
  for (let i = 0; i < s.length; i++) {
    const t = s[i]!;
    const n = s[i + 1];
    if (narrow(t) && n && narrow(n)) {
      rows.push([t, n]);
      i++;
    } else rows.push([t]);
  }
  return rows;
}

/** Gespeichertes Layout prüfen und bereinigen (nie Fehler werfen). Unbekannte Fotos fallen weg. */
export function sanitize(raw: unknown, valid: Set<string>, nextId: () => number): { kacheln: Kachel[]; warnings: string[] } {
  const warnings: string[] = [];
  const list = (raw as { kacheln?: unknown } | null)?.kacheln;
  if (!Array.isArray(list)) return { kacheln: [], warnings };
  const out: Kachel[] = [];
  for (const r of list as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined);
    const [x0, y0, b0, h0] = [num(r.x), num(r.y), num(r.b), num(r.h)];
    if (x0 === undefined || y0 === undefined || b0 === undefined || h0 === undefined) {
      warnings.push('Eine Kachel ohne gültige Zahlen wurde weggelassen.');
      continue;
    }
    const b = clamp(b0, 1, COLS);
    const pos = { x: clamp(x0, 1, COLS - b + 1), y: Math.max(1, y0), b, h: Math.max(1, h0) };
    if (Array.isArray(r.kreisel)) {
      const files = (r.kreisel as unknown[]).filter((f): f is string => typeof f === 'string' && valid.has(f));
      if (files.length !== (r.kreisel as unknown[]).length) warnings.push('Im Kreisel fehlten Fotos, die es im Album nicht mehr gibt.');
      out.push({ id: nextId(), kreisel: files, ...pos });
    } else if (typeof r.bild === 'string' && valid.has(r.bild)) {
      const f = r.fokus;
      const fokus: [number, number] | undefined =
        Array.isArray(f) && f.length === 2 && f.every((n) => typeof n === 'number' && Number.isFinite(n))
          ? [clamp(Math.round(f[0] as number), 0, 100), clamp(Math.round(f[1] as number), 0, 100)]
          : undefined;
      out.push({ id: nextId(), bild: r.bild, ...pos, fokus: fokus && !(fokus[0] === 50 && fokus[1] === 50) ? fokus : undefined });
    } else warnings.push(`Das Foto „${String(r.bild)}“ gibt es im Album nicht mehr – Kachel weggelassen.`);
  }
  return { kacheln: out, warnings };
}

/** Speicherformat: genau wie in der Vorgabe (eine Zeile je Kachel, nach y, x sortiert) */
export function format(tiles: Kachel[]): string {
  const rows = sortTiles(tiles).map((t) => {
    const pos = `"x": ${t.x}, "y": ${t.y}, "b": ${t.b}, "h": ${t.h}`;
    if (isKreisel(t)) return `    { "kreisel": [${t.kreisel.map((f) => JSON.stringify(f)).join(', ')}], ${pos} }`;
    const fokus = t.fokus && !(t.fokus[0] === 50 && t.fokus[1] === 50) ? `, "fokus": [${Math.round(t.fokus[0])}, ${Math.round(t.fokus[1])}]` : '';
    return `    { "bild": ${JSON.stringify(t.bild)}, ${pos}${fokus} }`;
  });
  return `{\n  "version": 1,\n  "kacheln": [${rows.length ? '\n' + rows.join(',\n') + '\n  ' : ''}]\n}\n`;
}

/**
 * „Vorschlag“: Fotos in Reihen über die volle Breite (12 Spalten). Je Reihe 2–4 Fotos, deren Breiten dem
 * Seitenverhältnis folgen; die Reihenhöhe ergibt sich daraus (3–8 Zeilen).
 */
export function suggest(items: { bild: string; ratio: number }[]): Omit<BildKachel, 'id'>[] {
  const out: Omit<BildKachel, 'id'>[] = [];
  let y = 1;
  let i = 0;
  while (i < items.length) {
    const left = items.length - i;
    let k = Math.min(left, 3);
    if (left > 3) {
      // Anzahl wählen, bei der die Reihenhöhe der Wunschhöhe (5 Zeilen) am nächsten kommt
      let bestScore = Infinity;
      for (let n = 2; n <= 4; n++) {
        const hs = COLS / items.slice(i, i + n).reduce((s, f) => s + f.ratio, 0);
        const score = Math.abs(hs - 5) + (left - n === 1 ? 2 : 0);
        if (score < bestScore) {
          bestScore = score;
          k = n;
        }
      }
    }
    const row = items.slice(i, i + k);
    i += k;
    if (row.length === 1) {
      const f = row[0]!;
      const [b, h] = startSize(f.ratio);
      out.push({ bild: f.bild, x: 1, y, b, h });
      y += h;
      continue;
    }
    const sum = row.reduce((s, f) => s + f.ratio, 0);
    const raw = row.map((f) => (COLS * f.ratio) / sum);
    const w = raw.map((r) => Math.max(2, Math.floor(r)));
    let total = w.reduce((s, n) => s + n, 0);
    while (total < COLS) {
      let j = 0;
      for (let m = 1; m < w.length; m++) if (raw[m]! - w[m]! > raw[j]! - w[j]!) j = m;
      w[j]!++;
      total++;
    }
    while (total > COLS) {
      let j = 0;
      for (let m = 1; m < w.length; m++) if (w[m]! > w[j]!) j = m;
      w[j]!--;
      total--;
    }
    const h = clamp(Math.round(COLS / sum), 3, 8);
    let x = 1;
    row.forEach((f, m) => {
      out.push({ bild: f.bild, x, y, b: w[m]!, h });
      x += w[m]!;
    });
    y += h;
  }
  return out;
}

/** Layout einer Übersichtsseite (Archiv: "album", Film: "film") prüfen und bereinigen; unbekannte und doppelte Karten fallen weg */
export function sanitizePage(raw: unknown, page: PageKind, valid: Set<string>, nextId: () => number): { kacheln: Kachel[]; warnings: string[] } {
  const warnings: string[] = [];
  const list = (raw as { kacheln?: unknown } | null)?.kacheln;
  if (!Array.isArray(list)) return { kacheln: [], warnings };
  const key = page === 'archiv' ? 'album' : 'film';
  const out: BildKachel[] = [];
  for (const r of list as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const id = r[key];
    if (typeof id !== 'string' || !valid.has(id) || out.some((k) => k.bild === id)) {
      warnings.push(`Die Karte „${String(id)}“ gibt es nicht (mehr) oder steht doppelt – weggelassen.`);
      continue;
    }
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined);
    const [x0, y0, b0, h0] = [num(r.x), num(r.y), num(r.b), num(r.h)];
    if (x0 === undefined || y0 === undefined || b0 === undefined || h0 === undefined) continue;
    const b = clamp(b0, 1, COLS);
    const f = r.fokus;
    const fokus: [number, number] | undefined =
      Array.isArray(f) && f.length === 2 && f.every((n) => typeof n === 'number' && Number.isFinite(n))
        ? [clamp(Math.round(f[0] as number), 0, 100), clamp(Math.round(f[1] as number), 0, 100)]
        : undefined;
    out.push({
      id: nextId(),
      bild: id,
      x: clamp(x0, 1, COLS - b + 1),
      y: Math.max(1, y0),
      b,
      h: Math.max(1, h0),
      fokus,
      titelbild: page === 'archiv' && typeof r.bild === 'string' ? r.bild : undefined,
    });
  }
  return { kacheln: out, warnings };
}

/** Speicherformat einer Übersichtsseite (siehe layout-spec, Erweiterung 16.12.2026) */
export function formatPage(tiles: Kachel[], page: PageKind): string {
  const key = page === 'archiv' ? 'album' : 'film';
  const rows = sortTiles(tiles)
    .filter((t): t is BildKachel => !isKreisel(t))
    .map((t) => {
      const bild = page === 'archiv' && t.titelbild ? `, "bild": ${JSON.stringify(t.titelbild)}` : '';
      const fokus = t.fokus ? `, "fokus": [${Math.round(t.fokus[0])}, ${Math.round(t.fokus[1])}]` : '';
      return `    { "${key}": ${JSON.stringify(t.bild)}, "x": ${t.x}, "y": ${t.y}, "b": ${t.b}, "h": ${t.h}${bild}${fokus} }`;
    });
  return `{\n  "version": 1,\n  "kacheln": [${rows.length ? '\n' + rows.join(',\n') + '\n  ' : ''}]\n}\n`;
}
