/**
 * Gestalten-Editor: reine Rechenlogik (keine Anzeige) – Kacheln, Überlappung, freie Plätze, Einrasten, Größe ziehen,
 * Ausrichten und das Speicherformat (src/data/layouts/<ordner>.json, siehe lib/layout.ts). Raster und Handy-Regel:
 * lib/raster.ts, Muster: lib/muster.ts.
 */
import {
  COLS,
  MIN_SIZE,
  STEP,
  factorOf,
  heightFor,
  overlap,
  parsePhone,
  scalePos,
  widthFor,
  type PhoneEntry,
  type PhoneItem,
  type Pos,
} from '../../lib/raster.ts';
import { anordnen, leseArchiv } from '../../lib/archiv-auto.ts';

export { COLS, MIN_SIZE, STEP, overlap };

export interface Foto {
  bild: string;
  thumb: string;
  gross: string;
  ratio: number;
  /** Video der Mappe: Adresse der Datei (dann ist `bild` ihr Dateiname und `gross` das Standbild) */
  video?: string;
  /** fast schwarz oder sehr dunkel (die Muster setzen es nicht groß) */
  dunkel?: boolean;
  /** Nur bei den Karten von Archiv und Film (dort ist `bild` die Kennung: Ordner des Albums bzw. id des Films) */
  titel?: string;
  /** Zeile unter dem Titel (Archiv: Monat und Jahr, Film: Hinweise) */
  sub?: string;
  /** Film: Kurztext */
  text?: string;
  /** Archiv: Dateiname des normalen Titelbilds */
  cover?: string;
  /** Archiv: „Groß im Archiv zeigen“ */
  vorn?: boolean;
  /** Standard-Ausschnitt der Karte in Prozent */
  focus?: [number, number];
}

/** Seite mit Karten statt Fotos */
export type PageKind = 'archiv' | 'film';

interface Basis extends Pos {
  id: number;
  /** Gesperrt: lässt sich nicht verschieben, die Muster lassen sie stehen */
  fest?: boolean;
  /** Gewähltes Seitenverhältnis (bleibt beim Vergrößern), siehe VERHAELTNISSE; fehlt = frei */
  verhaeltnis?: string;
}
export interface BildKachel extends Basis {
  bild: string;
  /** `bild` ist die Datei des Videos */
  video?: boolean;
  fokus?: [number, number];
  /** Archiv: anderes Titelbild des Albums (Dateiname) statt des normalen */
  titelbild?: string;
  /** Archiv: Platz und Größe von Hand gesetzt; ohne ordnet die Automatik die Karte an */
  eigen?: boolean;
}
export interface KreiselKachel extends Basis {
  kreisel: string[];
}
export type Kachel = BildKachel | KreiselKachel;
export const isKreisel = (k: Kachel): k is KreiselKachel => 'kreisel' in k;
export const isVideo = (k: Kachel): k is BildKachel => !isKreisel(k) && Boolean(k.video);

export const clone = (t: Kachel[]): Kachel[] => t.map((k) => (isKreisel(k) ? { ...k, kreisel: [...k.kreisel] } : { ...k, fokus: k.fokus ? ([...k.fokus] as [number, number]) : undefined }));

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const collides = (tiles: Kachel[], r: Pos, ignoreId?: number) => tiles.some((t) => t.id !== ignoreId && overlap(t, r));

/** Passt die Gruppe `moved` (neue Plätze) zu den übrigen? (im Raster und ohne Überlappung) */
export function fits(tiles: Kachel[], moved: (Pos & { id: number })[]) {
  const ids = new Set(moved.map((m) => m.id));
  const rest = tiles.filter((t) => !ids.has(t.id));
  return moved.every(
    (m, i) => m.x >= 1 && m.y >= 1 && m.x + m.b <= COLS + 1 && !rest.some((t) => overlap(t, m)) && !moved.some((o, j) => j > i && overlap(o, m)),
  );
}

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

/** Startgröße einer neuen Kachel: Breite nach Format, Höhe passend zum Foto */
export function startSize(ratio: number): [number, number] {
  const b = ratio > 1.15 ? 6 * STEP : 4 * STEP;
  return [b, heightFor(b, ratio)];
}

/** Größte Größe ab der Startgröße abwärts (gleiches Seitenverhältnis), die an dieser Stelle passt */
export function fitSize(tiles: Kachel[], x: number, y: number, b: number, h: number): { b: number; h: number } | null {
  for (let bb = b; bb >= 2 * STEP; bb -= 2) {
    const hh = Math.max(MIN_SIZE, Math.round((bb * h) / b));
    if (x + bb - 1 <= COLS && !collides(tiles, { x, y, b: bb, h: hh })) return { b: bb, h: hh };
  }
  return null;
}

const uniq = (n: number[]) => [...new Set(n)].sort((a, b) => a - b);
/** Sinnvolle Startstellen: Rand, linke und rechte bzw. obere und untere Kanten der vorhandenen Kacheln */
const spots = (tiles: Kachel[], b: number, h: number, extraX: number[] = [], extraY: number[] = []) => ({
  xs: uniq([1, COLS - b + 1, ...extraX, ...tiles.flatMap((t) => [t.x, t.x + t.b, t.x - b])]).filter((x) => x >= 1 && x + b <= COLS + 1),
  ys: uniq([1, bottomOf(tiles) + 1, ...extraY, ...tiles.flatMap((t) => [t.y, t.y + t.h, t.y - h])]).filter((y) => y >= 1),
});

/** Erster freier Platz in Leserichtung (oben links zuerst) */
export function firstFree(tiles: Kachel[], b: number, h: number): { x: number; y: number } {
  const { xs, ys } = spots(tiles, b, h);
  for (const y of ys) for (const x of xs) if (!collides(tiles, { x, y, b, h })) return { x, y };
  return { x: 1, y: bottomOf(tiles) + 1 };
}

/** Freier Platz, der dem Wunschplatz am nächsten liegt */
export function nearestFree(tiles: Kachel[], b: number, h: number, wx: number, wy: number): { x: number; y: number } {
  const { xs, ys } = spots(tiles, b, h, [clamp(wx, 1, COLS - b + 1)], [Math.max(1, wy)]);
  let best = { x: 1, y: bottomOf(tiles) + 1 };
  let bestD = Infinity;
  for (const y of ys)
    for (const x of xs) {
      const d = (x - wx) ** 2 + (y - wy) ** 2;
      if (d < bestD && !collides(tiles, { x, y, b, h })) {
        bestD = d;
        best = { x, y };
      }
    }
  return best;
}

// ---------- Einrasten ----------
/** Linien, an denen etwas einrasten kann: Ränder, Mitte der Fläche, Kanten und Mitten der anderen Kacheln */
export function snapLines(others: Pos[]) {
  return {
    x: uniq([1, COLS / 2 + 1, COLS + 1, ...others.flatMap((t) => [t.x, t.x + t.b / 2, t.x + t.b])]),
    y: uniq([1, ...others.flatMap((t) => [t.y, t.y + t.h / 2, t.y + t.h])]),
  };
}
/** Nächste Linie zu einer der Stellen `at` (höchstens `max` Schritte weg): Verschiebung und Linie */
export function snapTo(at: number[], lines: number[], max: number): { d: number; line?: number } {
  let best: { d: number; line?: number } = { d: 0 };
  let dist = max + 0.001;
  for (const a of at)
    for (const l of lines) {
      const d = l - a;
      // halbe Schritte (Mitten ungerader Kacheln) lassen sich nicht treffen
      if (Number.isInteger(d) && Math.abs(d) < dist) {
        dist = Math.abs(d);
        best = { d, line: l };
      }
    }
  return best;
}

// ---------- Größe ziehen ----------
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
/** Neue Lage, wenn der Griff `handle` um (dx, dy) Schritte gezogen wird; mit `ratio` bleibt das Seitenverhältnis */
export function resize(start: Pos, handle: Handle, dx: number, dy: number, ratio?: number): Pos {
  let left = start.x;
  let right = start.x + start.b;
  let top = start.y;
  let bottom = start.y + start.h;
  if (handle.includes('w')) left = clamp(left + dx, 1, right - MIN_SIZE);
  if (handle.includes('e')) right = clamp(right + dx, left + MIN_SIZE, COLS + 1);
  if (handle.includes('n')) top = clamp(top + dy, 1, bottom - MIN_SIZE);
  if (handle.includes('s')) bottom = Math.max(bottom + dy, top + MIN_SIZE);
  let b = right - left;
  let h = bottom - top;
  if (ratio) {
    const maxB = handle.includes('w') ? right - 1 : COLS + 1 - left;
    if (handle === 'n' || handle === 's') b = widthFor(h, ratio);
    b = clamp(b, MIN_SIZE, maxB);
    h = Math.max(MIN_SIZE, heightFor(b, ratio));
    if (handle.includes('n') && start.y + start.h - h < 1) {
      h = start.y + start.h - 1;
      b = clamp(widthFor(h, ratio), MIN_SIZE, maxB);
    }
  }
  return { x: handle.includes('w') ? right - b : left, y: handle.includes('n') ? bottom - h : top, b, h };
}

/** Auswahl der Seitenverhältnisse: Wert → Beschriftung; '' = frei */
export const VERHAELTNISSE: [string, string][] = [['', 'Frei'], ['original', 'Original'], ...['1:1', '4:5', '5:4', '3:2', '2:3', '16:9', '9:16'].map((v): [string, string] => [v, v])];
/** Zahl zum gewählten Verhältnis; `original` = das des Fotos */
export function ratioValue(v: string | undefined, original: number): number | undefined {
  if (v === 'original') return original;
  const m = v?.match(/^(\d+):(\d+)$/);
  return m ? Number(m[1]) / Number(m[2]) : undefined;
}

// ---------- Mehrere Kacheln ----------
export type Align = 'links' | 'mitte' | 'rechts' | 'oben' | 'halb' | 'unten' | 'breite' | 'hoehe';
/** Ausrichten bzw. gleiche Größe (Maß der zuerst gewählten Kachel); gibt die neuen Lagen zurück */
export function align(sel: Kachel[], mode: Align): (Pos & { id: number })[] {
  const first = sel[0]!;
  const left = Math.min(...sel.map((t) => t.x));
  const right = Math.max(...sel.map((t) => t.x + t.b));
  const top = Math.min(...sel.map((t) => t.y));
  const bottom = Math.max(...sel.map((t) => t.y + t.h));
  return sel.map((t) => {
    const p = { id: t.id, x: t.x, y: t.y, b: t.b, h: t.h };
    if (mode === 'links') p.x = left;
    if (mode === 'rechts') p.x = right - t.b;
    if (mode === 'mitte') p.x = Math.round((left + right - t.b) / 2);
    if (mode === 'oben') p.y = top;
    if (mode === 'unten') p.y = bottom - t.h;
    if (mode === 'halb') p.y = Math.round((top + bottom - t.h) / 2);
    if (mode === 'breite') p.b = Math.min(first.b, COLS + 1 - t.x);
    if (mode === 'hoehe') p.h = first.h;
    return p;
  });
}

export const sortTiles = <T extends Pos>(tiles: T[]) => [...tiles].sort((a, b) => a.y - b.y || a.x - b.x);

/** Handy-Regel der Seite Film (Archiv: handyAnordnung): Reihenfolge y, x; breite Karten (halbe Breite und mehr) allein, schmale paarweise */
export function mobileRows(tiles: Kachel[]): Kachel[][] {
  const s = sortTiles(tiles);
  const rows: Kachel[][] = [];
  const narrow = (t: Kachel) => !isKreisel(t) && t.b < COLS / 2;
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

/** Kacheln einer Mappe für die Handy-Regel (Lesereihenfolge, leere Kreisel fallen weg) mit den zugehörigen Kacheln */
export function phoneItems(tiles: Kachel[], prio: Set<string>): { items: PhoneItem[]; tiles: Kachel[] } {
  const s = sortTiles(tiles).filter((t) => !isKreisel(t) || t.kreisel.length);
  const items = s.map((t): PhoneItem => ({
    x: t.x,
    y: t.y,
    b: t.b,
    h: t.h,
    kind: isKreisel(t) ? 'kreisel' : t.video ? 'video' : 'bild',
    files: isKreisel(t) ? t.kreisel : [t.bild],
    prio: !isKreisel(t) && prio.has(t.bild),
  }));
  return { items, tiles: s };
}

// ---------- Lesen und Schreiben ----------
/** Zahlen einer gespeicherten Kachel ins 120er-Raster; undefined = unbrauchbar */
function position(r: Record<string, unknown>, factor: number): Pos | undefined {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const [x, y, b, h] = [num(r.x), num(r.y), num(r.b), num(r.h)];
  if (x === undefined || y === undefined || b === undefined || h === undefined) return undefined;
  const p = scalePos({ x, y, b, h }, factor);
  const bb = clamp(Math.round(p.b), 1, COLS);
  return { x: clamp(Math.round(p.x), 1, COLS - bb + 1), y: Math.max(1, Math.round(p.y)), b: bb, h: Math.max(1, Math.round(p.h)) };
}
/** Angaben, die nur der Editor braucht */
const editorOnly = (r: Record<string, unknown>) => ({
  ...(r.fest === true ? { fest: true } : {}),
  ...(typeof r.verhaeltnis === 'string' && VERHAELTNISSE.some(([v]) => v && v === r.verhaeltnis) ? { verhaeltnis: r.verhaeltnis } : {}),
});
const extra = (t: Kachel) => `${t.verhaeltnis ? `, "verhaeltnis": ${JSON.stringify(t.verhaeltnis)}` : ''}${t.fest ? ', "fest": true' : ''}`;
const list = (rows: string[]) => `[${rows.length ? '\n' + rows.join(',\n') + '\n  ' : ''}]`;

export interface Stand {
  kacheln: Kachel[];
  /** Eigene Handy-Sortierung; null = automatisch */
  handy: PhoneEntry[] | null;
  warnings: string[];
}

/** Gespeichertes Layout prüfen und bereinigen (nie Fehler werfen). Unbekannte Fotos fallen weg. */
export function sanitize(raw: unknown, fotos: Foto[], nextId: () => number): Stand {
  const warnings: string[] = [];
  const handy = parsePhone((raw as { handy?: unknown } | null)?.handy);
  const entries = (raw as { kacheln?: unknown } | null)?.kacheln;
  if (!Array.isArray(entries)) return { kacheln: [], handy, warnings };
  const valid = new Set(fotos.filter((f) => !f.video).map((f) => f.bild));
  const videos = new Set(fotos.filter((f) => f.video).map((f) => f.bild));
  const factor = factorOf(raw);
  const out: Kachel[] = [];
  for (const r of entries as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const pos = position(r, factor);
    if (!pos) {
      warnings.push('Eine Kachel ohne gültige Zahlen wurde weggelassen.');
      continue;
    }
    const f = r.fokus;
    const fokus: [number, number] | undefined =
      Array.isArray(f) && f.length === 2 && f.every((n) => typeof n === 'number' && Number.isFinite(n))
        ? [clamp(Math.round(f[0] as number), 0, 100), clamp(Math.round(f[1] as number), 0, 100)]
        : undefined;
    const own = fokus && !(fokus[0] === 50 && fokus[1] === 50) ? fokus : undefined;
    if (Array.isArray(r.kreisel)) {
      const files = (r.kreisel as unknown[]).filter((f): f is string => typeof f === 'string' && valid.has(f));
      if (files.length !== (r.kreisel as unknown[]).length) warnings.push('Im Kreisel fehlten Fotos, die es im Album nicht mehr gibt.');
      out.push({ id: nextId(), kreisel: files, ...pos, ...editorOnly(r) });
    } else if (typeof r.video === 'string' && videos.has(r.video)) {
      out.push({ id: nextId(), bild: r.video, video: true, ...pos, fokus: own, ...editorOnly(r) });
    } else if (typeof r.bild === 'string' && valid.has(r.bild)) {
      out.push({ id: nextId(), bild: r.bild, ...pos, fokus: own, ...editorOnly(r) });
    } else warnings.push(`„${String(r.bild ?? r.video)}“ gibt es im Album nicht mehr – Kachel weggelassen.`);
  }
  return { kacheln: out, handy, warnings };
}

/** Speicherformat (eine Zeile je Kachel, nach y, x sortiert), siehe lib/layout.ts */
export function format(tiles: Kachel[], handy: PhoneEntry[] | null = null): string {
  const rows = sortTiles(tiles).map((t) => {
    const pos = `"x": ${t.x}, "y": ${t.y}, "b": ${t.b}, "h": ${t.h}`;
    if (isKreisel(t)) return `    { "kreisel": [${t.kreisel.map((f) => JSON.stringify(f)).join(', ')}], ${pos}${extra(t)} }`;
    const fokus = t.fokus && !(t.fokus[0] === 50 && t.fokus[1] === 50) ? `, "fokus": [${Math.round(t.fokus[0])}, ${Math.round(t.fokus[1])}]` : '';
    return `    { "${t.video ? 'video' : 'bild'}": ${JSON.stringify(t.bild)}, ${pos}${fokus}${extra(t)} }`;
  });
  const phone = handy ? `,\n  "handy": ${list(handy.map((e) => `    ${JSON.stringify(e)}`))}` : '';
  return `{\n  "version": 2,\n  "spalten": ${COLS},\n  "kacheln": ${list(rows)}${phone}\n}\n`;
}

// ---------- Archiv: Automatik um die eigenen Karten herum ----------
/**
 * Alle Karten neu anordnen: eigene (und gesperrte) behalten Platz und Größe, der Rest füllt auf. `vorrang` = gerade
 * bewegte Karten; liegt eine andere eigene Karte im Weg, weicht sie aus. `ratio` = Format des gezeigten Titelbilds.
 */
export function ordneArchiv(tiles: Kachel[], reihenfolge: { bild: string; vorn?: boolean }[], ratio: (t: BildKachel) => number, vorrang: number[] = []): Kachel[] {
  const karten = tiles.filter((t): t is BildKachel => !isKreisel(t));
  const by = new Map(karten.map((t) => [t.bild, t]));
  const eigen = karten.filter((t) => t.eigen || t.fest).sort((a, b) => Number(vorrang.includes(b.id)) - Number(vorrang.includes(a.id)) || Number(b.fest ?? false) - Number(a.fest ?? false));
  const plaetze = anordnen(
    reihenfolge.flatMap(({ bild: id, vorn }) => (by.has(id) ? [{ id, ratio: ratio(by.get(id)!), gross: vorn }] : [])),
    eigen.map((t) => ({ id: t.bild, x: t.x, y: t.y, b: t.b, h: t.h })),
  );
  return plaetze.map(({ id, ...p }) => ({ ...by.get(id)!, ...p }));
}

/** Datei des Archivs lesen: immer alle Alben als Karten; Plätze (noch ohne Automatik) nur bei den eigenen */
export function sanitizeArchiv(raw: unknown, alben: string[], nextId: () => number): Kachel[] {
  const own = leseArchiv(raw);
  const extras = new Map(((raw as { kacheln?: Record<string, unknown>[] } | null)?.kacheln ?? []).map((k) => [k?.album, k]));
  return alben.map((bild): BildKachel => {
    const e = own.get(bild);
    return {
      id: nextId(),
      bild,
      ...(e?.platz ?? { x: 1, y: 1, b: 1, h: 1 }),
      ...(e?.platz ? { eigen: true, ...editorOnly(extras.get(bild)!) } : {}),
      fokus: e?.fokus,
      titelbild: e?.bild,
    };
  });
}

/** Speicherformat des Archivs: nur was von der Automatik abweicht */
export function formatArchiv(tiles: Kachel[]): string {
  const rows = sortTiles(tiles).flatMap((t) => {
    if (isKreisel(t) || !(t.eigen || t.fest || t.titelbild || t.fokus)) return [];
    const pos = t.eigen || t.fest ? `, "x": ${t.x}, "y": ${t.y}, "b": ${t.b}, "h": ${t.h}` : '';
    const bild = t.titelbild ? `, "bild": ${JSON.stringify(t.titelbild)}` : '';
    const fokus = t.fokus ? `, "fokus": [${Math.round(t.fokus[0])}, ${Math.round(t.fokus[1])}]` : '';
    return [`    { "album": ${JSON.stringify(t.bild)}${pos}${bild}${fokus}${pos ? extra(t) : ''} }`];
  });
  return `{\n  "version": 2,\n  "spalten": ${COLS},\n  "automatik": true,\n  "kacheln": ${list(rows)}\n}\n`;
}

/** Layout der Seite Film ("film") prüfen und bereinigen; unbekannte und doppelte Karten fallen weg */
export function sanitizePage(raw: unknown, page: 'film', valid: Set<string>, nextId: () => number): { kacheln: Kachel[]; warnings: string[] } {
  const warnings: string[] = [];
  const list = (raw as { kacheln?: unknown } | null)?.kacheln;
  if (!Array.isArray(list)) return { kacheln: [], warnings };
  const key = page;
  const factor = factorOf(raw);
  const out: BildKachel[] = [];
  for (const r of list as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const id = r[key];
    if (typeof id !== 'string' || !valid.has(id) || out.some((k) => k.bild === id)) {
      warnings.push(`Die Karte „${String(id)}“ gibt es nicht (mehr) oder steht doppelt – weggelassen.`);
      continue;
    }
    const pos = position(r, factor);
    if (!pos) continue;
    const f = r.fokus;
    const fokus: [number, number] | undefined =
      Array.isArray(f) && f.length === 2 && f.every((n) => typeof n === 'number' && Number.isFinite(n))
        ? [clamp(Math.round(f[0] as number), 0, 100), clamp(Math.round(f[1] as number), 0, 100)]
        : undefined;
    out.push({
      id: nextId(),
      bild: id,
      ...pos,
      ...editorOnly(r),
      fokus,
    });
  }
  return { kacheln: out, warnings };
}

/** Speicherformat der Seite Film */
export function formatPage(tiles: Kachel[], page: 'film'): string {
  const key = page;
  const rows = sortTiles(tiles)
    .filter((t): t is BildKachel => !isKreisel(t))
    .map((t) => {
      const fokus = t.fokus ? `, "fokus": [${Math.round(t.fokus[0])}, ${Math.round(t.fokus[1])}]` : '';
      return `    { "${key}": ${JSON.stringify(t.bild)}, "x": ${t.x}, "y": ${t.y}, "b": ${t.b}, "h": ${t.h}${fokus}${extra(t)} }`;
    });
  return `{\n  "version": 2,\n  "spalten": ${COLS},\n  "kacheln": ${list(rows)}\n}\n`;
}
