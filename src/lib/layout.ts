/**
 * Layout einer Mappe im Portfolio (seit 15.12.2026, Jesko): Fotos frei aufs Raster legen, Größe und Ausschnitt wählen,
 * dazu „Fotokreisel“ (seitlich blätterbarer Streifen) und das Video der Mappe. Gebaut wird im Editor auf /gestalten/; er
 * schreibt pro Album eine Datei src/data/layouts/<Ordner des Albums>.json (Ordner = gallery.folder). Ohne Datei (oder ohne
 * Kacheln darin) gilt die automatische Anordnung (auto-layout.ts).
 *
 * Format (Version 2, seit 23.12.2026):
 *   { "version": 2, "spalten": 120,
 *     "kacheln": [ { "bild": "a.jpg", "x": 1, "y": 1, "b": 60, "h": 80, "fokus": [50, 40] },
 *                  { "kreisel": ["a.jpg", "b.jpg"], "x": 1, "y": 81, "b": 120, "h": 40 },
 *                  { "video": "film.mp4", "x": 61, "y": 1, "b": 60, "h": 34 } ],
 *     "handy": [ { "bild": "a.jpg", "breite": "ganz" }, { "video": "film.mp4", "breite": "halb", "aus": true } ] }
 * x, y = Startschritt (1-basiert), b = Breite (1–120), h = Höhe; ein Schritt ist 1/120 der Breite (samt Abstand), siehe
 * raster.ts. "handy" (freiwillig) = eigene Reihenfolge am Handy. Dateien ohne "spalten" sind 12er-Layouts und werden beim
 * Lesen mit Faktor 10 umgerechnet. "verhaeltnis" und "fest" sind nur für den Editor.
 *
 * Robustheit: Das Layout kommt aus dem Editor online – ein Fehler darf die Website nie lahmlegen. Ungültiges JSON, falsche
 * Zahlen, Fotos, die es im Album nicht (mehr) gibt: nie ein Abbruch des Baus, sondern eine Warnung; Zahlen werden auf gültige
 * Bereiche begrenzt, unbekannte Fotos fallen weg, bleibt keine Kachel übrig, gilt die automatische Anordnung.
 */
import type { Gallery, GalleryImage } from './galleries';
import type { AutoTile } from './auto-layout';
import { anordnen, handyAnordnung, leseArchiv } from './archiv-auto';
import { COLS, STEP, factorOf, parsePhone, phonePlaces, scalePos, type PhoneEntry, type PhoneItem, type PhonePlace } from './raster';

/** Größte Höhe (Schritte) einer Kachel – nur Schutz vor Tippfehlern */
const MAX_ROWS = 120 * STEP;
/** Größte Zeile, in der eine Kachel beginnen darf */
const MAX_Y = 10000 * STEP;
/** Näherung der Inhaltsbreite in vw (Seitenrand abgezogen) für `sizes`, wie im Portfolio */
const CONTENT_VW = 85;

export interface LayoutTile {
  x: number;
  y: number;
  b: number;
  h: number;
  /** Foto der Kachel (bei Kreisel und Video: undefined) */
  image?: GalleryImage;
  /** Fotos des Kreisels (sonst undefined) */
  kreisel?: GalleryImage[];
  /** Video (Dateiname in public/videos/) */
  video?: string;
  /** Ausschnitt in Prozent */
  fokus: [number, number];
  /** Platz am Handy */
  phone: PhonePlace;
}

export interface MappeLayout {
  /** Schritte je Rasterzeile (siehe rowStep) */
  step: number;
  /** In Lesereihenfolge (y, dann x) */
  tiles: LayoutTile[];
  /** Alle Fotos in Lesereihenfolge, ohne Doppelte – so stehen sie in der Großansicht (Lightbox) */
  images: GalleryImage[];
}

// Als Text laden (nicht als JSON-Modul): ein kaputtes JSON bricht sonst schon beim Laden den ganzen Bau ab
const files = import.meta.glob<string>('/src/data/layouts/*.json', { eager: true, query: '?raw', import: 'default' });

const baseName = (p: string) => (p.trim().split('/').pop() ?? '').toLowerCase();
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const focusOf = (v: unknown): [number, number] | undefined => {
  const [x, y] = Array.isArray(v) ? [num(v[0]), num(v[1])] : [undefined, undefined];
  return x === undefined || y === undefined ? undefined : [clamp(x, 0, 100), clamp(y, 0, 100)];
};

/**
 * Größter gemeinsamer Teiler aller Zeilenanfänge und Höhen: so hoch (in Schritten) wird eine Rasterzeile. Der Browser
 * rundet jede Zeile ab; mit 10× so vielen Zeilen lägen lange Seiten um einige Pixel daneben. Umgerechnete 12er-Layouts
 * bekommen so wieder genau ihre alten Zeilen.
 */
function rowStep(tiles: { y: number; h: number }[]): number {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  return tiles.reduce((g, t) => gcd(gcd(g, t.y - 1), t.h), 0) || 1;
}

/** Zahlen einer Kachel prüfen, ins 120er-Raster umrechnen und begrenzen */
function position(k: Record<string, unknown>, f: number) {
  const [x0, y0, b0, h0] = [num(k.x), num(k.y), num(k.b), num(k.h)];
  if (x0 === undefined || y0 === undefined || b0 === undefined || h0 === undefined) return undefined;
  const p = scalePos({ x: x0, y: y0, b: b0, h: h0 }, f);
  const x = clamp(Math.round(p.x), 1, COLS);
  const pos = { x, y: clamp(Math.round(p.y), 1, MAX_Y), b: clamp(Math.round(p.b), 1, COLS - x + 1), h: clamp(Math.round(p.h), 1, MAX_ROWS) };
  return { ...pos, exact: pos.x === p.x && pos.y === p.y && pos.b === p.b && pos.h === p.h };
}

function read(name: string, warn: (msg: string) => void, stays: string): { kacheln?: unknown; handy?: unknown } | undefined {
  const raw = files[`/src/data/layouts/${name}.json`];
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) ?? undefined;
  } catch (e) {
    warn(`kein gültiges JSON (${(e as Error).message}) – ${stays}.`);
    return undefined;
  }
}

/** Eigenes Layout des Albums, sonst die automatische Anordnung `auto`; dazu die eigene Handy-Sortierung */
export function getLayout(gallery: Gallery, auto: AutoTile[], prio: string[] = []): MappeLayout {
  const warn = (msg: string) => console.warn(`[layout] ${gallery.folder}.json: ${msg}`);
  const data = read(gallery.folder, warn, 'das Album bleibt automatisch angeordnet');
  const handy = parsePhone(data?.handy);
  const build = (list: unknown[], f: number) => tilesFrom(gallery, list, f, handy, new Set(prio), warn);
  if (data && !Array.isArray(data.kacheln)) warn('keine Liste „kacheln“ – das Album bleibt automatisch angeordnet.');
  else if (data && (data.kacheln as unknown[]).length) {
    const own = build(data.kacheln as unknown[], factorOf(data));
    if (own.tiles.length) return own;
    warn('keine gültige Kachel übrig – das Album bleibt automatisch angeordnet.');
  }
  return build(auto, 1);
}

function tilesFrom(
  gallery: Gallery,
  list: unknown[],
  f: number,
  handy: PhoneEntry[] | null,
  prio: Set<string>,
  warn: (msg: string) => void,
): MappeLayout {
  // Dateiname ohne Pfad, klein geschrieben → Foto des Albums
  const byName = new Map<string, GalleryImage>();
  for (const img of gallery.images) byName.set(baseName(img.file), img);
  const find = (name: unknown): GalleryImage | undefined => {
    const img = typeof name === 'string' ? byName.get(baseName(name)) : undefined;
    if (!img) warn(`Foto „${String(name)}“ gibt es im Album nicht – weggelassen.`);
    return img;
  };

  const found: Omit<LayoutTile, 'phone'>[] = [];
  list.forEach((raw, n) => {
    const k = raw as Record<string, unknown> | null;
    if (!k || typeof k !== 'object') return warn(`Kachel ${n + 1} ist keine Kachel – weggelassen.`);
    const p = position(k, f);
    if (!p) return warn(`Kachel ${n + 1}: x, y, b und h müssen Zahlen sein – weggelassen.`);
    const { exact, ...pos } = p;
    if (!exact) warn(`Kachel ${n + 1}: Zahlen auf gültige Werte begrenzt.`);
    const fokus = focusOf(k.fokus) ?? [50, 50];

    if (Array.isArray(k.kreisel)) {
      const imgs = k.kreisel.map(find).filter((i): i is GalleryImage => Boolean(i));
      if (!imgs.length) return warn(`Kachel ${n + 1}: kein Foto des Kreisels gefunden – weggelassen.`);
      found.push({ ...pos, kreisel: imgs, fokus });
    } else if (typeof k.video === 'string') {
      if (k.video !== gallery.entry.data.mappeVideo && !gallery.entry.data.videos.some((v) => v.datei === k.video)) return warn(`Kachel ${n + 1}: Video „${k.video}“ gehört nicht (mehr) zum Album – weggelassen.`);
      found.push({ ...pos, video: k.video, fokus });
    } else {
      const image = find(k.bild);
      if (image) found.push({ ...pos, image, fokus });
    }
  });

  // Lesereihenfolge: zuerst nach Zeile, dann nach Spalte (sort ist stabil; gleiche Plätze bleiben in Dateireihenfolge)
  found.sort((a, b) => a.y - b.y || a.x - b.x);
  const items: PhoneItem[] = found.map((t) => ({
    x: t.x,
    y: t.y,
    b: t.b,
    h: t.h,
    kind: t.kreisel ? 'kreisel' : t.video ? 'video' : 'bild',
    files: t.video ? [t.video] : (t.kreisel ?? [t.image!]).map((i) => i.file),
    prio: Boolean(t.image && prio.has(t.image.file)),
  }));
  const places = phonePlaces(items, handy);
  const tiles = found.map((t, i) => ({ ...t, phone: places[i]! }));

  const images: GalleryImage[] = [];
  for (const t of tiles) {
    for (const img of t.kreisel ?? (t.image ? [t.image] : [])) if (!images.includes(img)) images.push(img);
  }
  return { tiles, images, step: rowStep(tiles) };
}

const round = (n: number, d = 1) => Number(n.toFixed(d));

/** `sizes` für ein Foto der Kachel: Computer/Tablet b/120 der Inhaltsbreite, Handy volle oder halbe Breite */
export function tileSizes(tile: LayoutTile): string {
  return `(max-width: 699.98px) ${tile.phone.span === 2 ? 92 : 45}vw, ${round((tile.b / COLS) * CONTENT_VW)}vw`;
}

/** `sizes` der Fotos im Kreisel: Höhe der Kachel × Seitenverhältnis; Handy 58vw × Seitenverhältnis */
export function kreiselSizes(tile: LayoutTile, ratio: number): string {
  const rowVw = CONTENT_VW / COLS;
  return `(max-width: 699.98px) ${round(58 * ratio)}vw, ${round(tile.h * rowVw * ratio)}vw`;
}

/** `sizes` des ersten Fotos in Lesereihenfolge (für das Vorladen des obersten Bildes der Seite) */
export function firstSizes(layout: MappeLayout): string {
  const img = layout.images[0]!;
  const tile = layout.tiles.find((t) => (t.kreisel ?? [t.image]).includes(img))!;
  return tile.kreisel ? kreiselSizes(tile, img.src.width / img.src.height) : tileSizes(tile);
}

// ---------- Übersichtsseiten Archiv und Film (seit 16.12.2026) ----------
// Dateien src/data/layouts/_archiv.json und _film.json (Unterstrich = Seite, kein Album; ein Album-Ordner heißt nie so).
// Eine Kachel ist eine ganze Karte (Bild + Beschriftung). Film: { "film": <id>, x, y, b, h, "fokus"? }, feste Plätze.
// Archiv (seit 24.12.2026): die Automatik ordnet immer alle Alben an, die Datei enthält nur Jeskos eigene Einstellungen
// (archiv-auto.ts). Robustheit wie bei den Mappen: nie ein Abbruch des Baus.

export type PageName = 'film';

export interface PageTile {
  /** id des Films */
  id: string;
  /** x, b in Schritten; y, h in Rasterzeilen (pageRowStep Schritte) */
  x: number;
  y: number;
  b: number;
  h: number;
  /** Ausschnitt in Prozent; undefined = Standard der Karte */
  fokus?: [number, number];
  /** Handy: 2 = volle Breite, 1 = halbe Breite */
  span: 1 | 2;
  /** Seitenverhältnis des Bildteils als CSS-Angabe „b / h“ in Schritten (ohne die Beschriftung von 2 alten Kästchen) */
  ar: string;
}

/** Layout einer Seite oder undefined (keine Datei, ungültig, nichts übrig) → die Seite bleibt automatisch angeordnet */
export function getPageLayout(page: PageName, known: (id: string) => boolean): PageTile[] | undefined {
  const name = `_${page}`;
  const warn = (msg: string) => console.warn(`[layout] ${name}.json: ${msg}`);
  const data = read(name, warn, 'die Seite bleibt automatisch angeordnet');
  if (!data) return undefined;
  const list = data.kacheln;
  if (!Array.isArray(list)) {
    warn('keine Liste „kacheln“ – die Seite bleibt automatisch angeordnet.');
    return undefined;
  }
  const key = page;
  const tiles: PageTile[] = [];
  const seen = new Set<string>();
  list.forEach((raw, n) => {
    const k = raw as Record<string, unknown> | null;
    if (!k || typeof k !== 'object') return warn(`Kachel ${n + 1} ist keine Kachel – weggelassen.`);
    const id = k[key];
    if (typeof id !== 'string' || !known(id)) return warn(`Kachel ${n + 1}: ${key} „${String(id)}“ gibt es nicht – weggelassen.`);
    if (seen.has(id)) return warn(`Kachel ${n + 1}: „${id}“ steht schon im Layout – weggelassen.`);
    const p = position(k, factorOf(data));
    if (!p) {
      return warn(`Kachel ${n + 1}: x, y, b und h müssen Zahlen sein – weggelassen.`);
    }
    seen.add(id);
    const { exact: _, ...pos } = p;
    tiles.push({ id, ...pos, fokus: focusOf(k.fokus), span: 2, ar: '' });
  });
  if (!tiles.length) {
    warn('keine gültige Kachel übrig – die Seite bleibt automatisch angeordnet.');
    return undefined;
  }
  tiles.sort((a, b) => a.y - b.y || a.x - b.x);
  // Handy: b ≥ 60 (halbe Breite) volle Breite, schmalere paarweise (eine übrig bleibende volle Breite)
  let run: PageTile[] = [];
  const flush = () => {
    run.forEach((t, i) => {
      t.span = i % 2 === 0 && i === run.length - 1 ? 2 : 1;
    });
    run = [];
  };
  for (const t of tiles) {
    if (t.b >= COLS / 2) {
      flush();
      t.span = 2;
    } else run.push(t);
  }
  flush();
  const cap = 2 * STEP;
  for (const t of tiles) t.ar = `${t.b} / ${Math.max(STEP, t.h - cap)}`;
  // y und h in Rasterzeilen (dazu die Zeilenhöhe in page-layout-assets.ts über pageRowStep)
  const step = rowStep(tiles);
  pageSteps[page] = step;
  for (const t of tiles) {
    t.y = (t.y - 1) / step + 1;
    t.h /= step;
  }
  return tiles;
}

const pageSteps: Partial<Record<PageName, number>> = {};
/** Schritte je Rasterzeile der Seite (1, wenn sie kein Layout hat) */
export function pageRowStep(page: PageName): number {
  if (!pageSteps[page]) getPageLayout(page, () => true);
  return pageSteps[page] ?? 1;
}

/** Bildbreite (vw) für `sizes` einer Seiten-Kachel: Computer b/12 der Inhaltsbreite, Handy volle oder halbe Breite */
export const pageTileSizes = (t: PageTile) => `(max-width: 699.98px) ${t.span === 2 ? 92 : 45}vw, ${round((t.b / COLS) * CONTENT_VW)}vw`;

export interface ArchivTile<T> {
  item: T;
  /** Titelbild (eigenes aus der Datei oder das des Albums) und Ausschnitt */
  img: GalleryImage;
  pos: string;
  x: number;
  y: number;
  b: number;
  h: number;
  /** Handy: Reihenfolge, Anteil an der Zeile, Seitenverhältnis */
  phone: { order: number; anteil: number; ar: number };
  sizes: string;
}
const archivEigene = () => leseArchiv(read('_archiv', (msg) => console.warn(`[layout] _archiv.json: ${msg}`), 'alles bleibt automatisch angeordnet'));
/** Bild und Ausschnitt jedes Albums, wie das Archiv sie zeigt (eigene Wahl aus _archiv.json, sonst das Titelbild) – auch fürs Teilen */
export function archivBilder(galleries: Gallery[], own = archivEigene()): Map<string, { img: GalleryImage; pos: string }> {
  return new Map(
    galleries.map((g) => {
      const e = own.get(g.folder);
      const img = (e?.bild && g.images.find((im) => im.file.toLowerCase() === e.bild!.trim().toLowerCase())) || g.cover;
      const pos = e?.fokus ? `${e.fokus[0]}% ${e.fokus[1]}%` : img === g.cover ? g.cover.focus : '50% 50%';
      return [g.folder, { img, pos }];
    }),
  );
}
/** Archiv: alle Alben (in ihrer Reihenfolge) um die eigenen Einstellungen aus _archiv.json herum angeordnet */
export function getArchivLayout<T extends Gallery>(galleries: T[]): ArchivTile<T>[] {
  const own = archivEigene();
  const bilder = archivBilder(galleries, own);
  const cards = new Map(
    galleries.map((g) => {
      const { img, pos } = bilder.get(g.folder)!;
      return [g.folder, { item: g, img, pos, id: g.folder, ratio: img.src.width / img.src.height, gross: g.featured }] as const;
    }),
  );
  const places = anordnen([...cards.values()], [...own].flatMap(([id, e]) => (e.platz ? [{ id, ...e.platz }] : [])));
  const phone = new Map(handyAnordnung(places.map((p) => cards.get(p.id)!)).map((p, order) => [p.id, { ...p, order }]));
  return places.map(({ id, ...p }) => {
    const { item, img, pos } = cards.get(id)!;
    const ph = phone.get(id)!;
    return { item, img, pos, ...p, phone: ph, sizes: `(max-width: 699.98px) ${round(ph.anteil * 92)}vw, ${round((p.b / COLS) * CONTENT_VW)}vw` };
  });
}
