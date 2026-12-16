/**
 * Eigenes Layout einer Mappe (seit 15.12.2026, Jesko): Fotos frei auf ein 12er-Raster legen, Größe und Ausschnitt wählen,
 * dazu ein „Fotokreisel“ (seitlich blätterbarer Streifen). Gebaut wird das Layout im Editor auf /gestalten/; er schreibt
 * pro Album eine Datei src/data/layouts/<Ordner des Albums>.json (Ordner = gallery.folder). Gibt es keine Datei, bleibt
 * alles automatisch wie bisher (arrange.ts im Portfolio, Blätter auf der Mappen-Seite).
 *
 * Format (Version 1):
 *   { "version": 1, "kacheln": [
 *       { "bild": "dscf6703.jpg", "x": 1, "y": 1, "b": 6, "h": 8, "fokus": [50, 40] },
 *       { "kreisel": ["a.jpg", "b.jpg"], "x": 1, "y": 9, "b": 12, "h": 4 } ] }
 * x, y = Startspalte/-zeile (1-basiert), b = Breite in Spalten (1–12), h = Höhe in Zeilen; Zeilen sind so hoch wie eine
 * Spalte breit ist (quadratische Zellen). fokus = Ausschnitt (object-position in Prozent, Standard 50/50).
 *
 * Robustheit: Das Layout kommt aus dem Editor online – ein Fehler darf die Website nie lahmlegen. Ungültiges JSON, falsche
 * Zahlen, Fotos, die es im Album nicht (mehr) gibt: nie ein Abbruch des Baus, sondern eine Warnung; Zahlen werden auf gültige
 * Bereiche begrenzt, unbekannte Fotos fallen weg, bleibt keine Kachel übrig, gilt die automatische Anordnung.
 */
import type { Gallery, GalleryImage } from './galleries';

export const GRID_COLS = 12;
/** Größte Höhe (Zeilen) einer Kachel – nur Schutz vor Tippfehlern */
const MAX_ROWS = 120;
/** Näherung der Inhaltsbreite in vw (Seitenrand abgezogen) für `sizes`, wie im Portfolio */
const CONTENT_VW = 85;

export interface LayoutTile {
  x: number;
  y: number;
  b: number;
  h: number;
  /** Foto der Kachel (bei einem Kreisel: undefined) */
  image?: GalleryImage;
  /** Fotos des Kreisels (sonst undefined) */
  kreisel?: GalleryImage[];
  /** Ausschnitt in Prozent */
  fokus: [number, number];
  /** Handy: 2 = volle Breite, 1 = halbe Breite (zwei schmale Kacheln nebeneinander) */
  phone: 1 | 2;
}

export interface MappeLayout {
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

/** Layout des Albums oder undefined (keine Datei, ungültig, nichts übrig) → automatische Anordnung */
export function getLayout(gallery: Gallery): MappeLayout | undefined {
  const path = `/src/data/layouts/${gallery.folder}.json`;
  const raw = files[path];
  if (raw === undefined) return undefined;
  const warn = (msg: string) => console.warn(`[layout] ${gallery.folder}.json: ${msg}`);

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    warn(`kein gültiges JSON (${(e as Error).message}) – das Album bleibt automatisch angeordnet.`);
    return undefined;
  }
  const list = (data as { kacheln?: unknown } | null)?.kacheln;
  if (!Array.isArray(list)) {
    warn('keine Liste „kacheln“ – das Album bleibt automatisch angeordnet.');
    return undefined;
  }

  // Dateiname ohne Pfad, klein geschrieben → Foto des Albums
  const byName = new Map<string, GalleryImage>();
  for (const img of gallery.images) byName.set(baseName(img.file), img);
  const find = (name: unknown): GalleryImage | undefined => {
    const img = typeof name === 'string' ? byName.get(baseName(name)) : undefined;
    if (!img) warn(`Foto „${String(name)}“ gibt es im Album nicht – weggelassen.`);
    return img;
  };

  const tiles: LayoutTile[] = [];
  list.forEach((raw, n) => {
    const k = raw as Record<string, unknown> | null;
    if (!k || typeof k !== 'object') return warn(`Kachel ${n + 1} ist keine Kachel – weggelassen.`);
    const x0 = num(k.x);
    const y0 = num(k.y);
    const b0 = num(k.b);
    const h0 = num(k.h);
    if (x0 === undefined || y0 === undefined || b0 === undefined || h0 === undefined) {
      return warn(`Kachel ${n + 1}: x, y, b und h müssen Zahlen sein – weggelassen.`);
    }
    const x = clamp(Math.round(x0), 1, GRID_COLS);
    const y = clamp(Math.round(y0), 1, 10000);
    const b = clamp(Math.round(b0), 1, GRID_COLS - x + 1);
    const h = clamp(Math.round(h0), 1, MAX_ROWS);
    if (x !== x0 || y !== y0 || b !== b0 || h !== h0) warn(`Kachel ${n + 1}: Zahlen auf gültige Werte begrenzt.`);

    const fk = Array.isArray(k.fokus) ? k.fokus : undefined;
    const fx = num(fk?.[0]);
    const fy = num(fk?.[1]);
    const fokus: [number, number] = [fx === undefined ? 50 : clamp(fx, 0, 100), fy === undefined ? 50 : clamp(fy, 0, 100)];

    if (Array.isArray(k.kreisel)) {
      const imgs = k.kreisel.map(find).filter((i): i is GalleryImage => Boolean(i));
      if (!imgs.length) return warn(`Kachel ${n + 1}: kein Foto des Kreisels gefunden – weggelassen.`);
      tiles.push({ x, y, b, h, kreisel: imgs, fokus, phone: 2 });
    } else {
      const image = find(k.bild);
      if (!image) return;
      tiles.push({ x, y, b, h, image, fokus, phone: 2 });
    }
  });
  if (!tiles.length) {
    warn('keine gültige Kachel übrig – das Album bleibt automatisch angeordnet.');
    return undefined;
  }

  // Lesereihenfolge: zuerst nach Zeile, dann nach Spalte (sort ist stabil; gleiche Plätze bleiben in Dateireihenfolge)
  tiles.sort((a, b) => a.y - b.y || a.x - b.x);

  // Handy: Kacheln mit b ≥ 6 und Kreisel volle Breite; schmalere paarweise nebeneinander (in Lesereihenfolge, eine
  // Reihe schmaler Kacheln endet an der nächsten breiten); eine übrig bleibende schmale Kachel volle Breite
  let run: LayoutTile[] = [];
  const flush = () => {
    run.forEach((t, i) => {
      t.phone = i % 2 === 0 && i === run.length - 1 ? 2 : 1;
    });
    run = [];
  };
  for (const t of tiles) {
    if (t.kreisel || t.b >= 6) {
      flush();
      t.phone = 2;
    } else run.push(t);
  }
  flush();

  const images: GalleryImage[] = [];
  for (const t of tiles) {
    for (const img of t.kreisel ?? [t.image!]) if (!images.includes(img)) images.push(img);
  }
  return { tiles, images };
}

const round = (n: number, d = 1) => Number(n.toFixed(d));

/** `sizes` für ein Foto der Kachel: Computer/Tablet b/12 der Inhaltsbreite, Handy volle oder halbe Breite */
export function tileSizes(tile: LayoutTile): string {
  return `(max-width: 699.98px) ${tile.phone === 2 ? 92 : 45}vw, ${round((tile.b / GRID_COLS) * CONTENT_VW)}vw`;
}

/** `sizes` der Fotos im Kreisel: Höhe der Kachel (≈ h Zeilen) × Seitenverhältnis; Handy 58vw × Seitenverhältnis */
export function kreiselSizes(tile: LayoutTile, ratio: number): string {
  const rowVw = CONTENT_VW / GRID_COLS; // eine Zeile ≈ eine Spalte (ohne Abstände)
  return `(max-width: 699.98px) ${round(58 * ratio)}vw, ${round(tile.h * rowVw * ratio)}vw`;
}

/** `sizes` des ersten Fotos in Lesereihenfolge (für das Vorladen des obersten Bildes der Seite) */
export function firstSizes(layout: MappeLayout): string {
  const img = layout.images[0]!;
  const tile = layout.tiles.find((t) => (t.kreisel ?? [t.image!]).includes(img))!;
  return tile.kreisel ? kreiselSizes(tile, img.src.width / img.src.height) : tileSizes(tile);
}

// ---------- Übersichtsseiten Archiv und Film (seit 16.12.2026) ----------
// Dateien src/data/layouts/_archiv.json und _film.json (Unterstrich = Seite, kein Album; ein Album-Ordner heißt nie so).
// Eine Kachel ist eine ganze Karte (Bild + Beschriftung). Archiv: { "album": <Ordner>, x, y, b, h, "bild"?, "fokus"? },
// Film: { "film": <id>, x, y, b, h, "fokus"? }. Robustheit wie bei den Mappen: nie ein Abbruch des Baus.

export type PageName = 'archiv' | 'film';

export interface PageTile {
  /** Ordner des Albums (Archiv) bzw. id des Films */
  id: string;
  x: number;
  y: number;
  b: number;
  h: number;
  /** Archiv: anderes Titelbild des Albums (Dateiname) */
  bild?: string;
  /** Ausschnitt in Prozent; undefined = Standard der Karte */
  fokus?: [number, number];
  /** Handy: 2 = volle Breite, 1 = halbe Breite */
  phone: 1 | 2;
}

/** Layout einer Seite oder undefined (keine Datei, ungültig, nichts übrig) → die Seite bleibt automatisch angeordnet */
export function getPageLayout(page: PageName, known: (id: string) => boolean): PageTile[] | undefined {
  const name = `_${page}`;
  const raw = files[`/src/data/layouts/${name}.json`];
  if (raw === undefined) return undefined;
  const warn = (msg: string) => console.warn(`[layout] ${name}.json: ${msg}`);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    warn(`kein gültiges JSON (${(e as Error).message}) – die Seite bleibt automatisch angeordnet.`);
    return undefined;
  }
  const list = (data as { kacheln?: unknown } | null)?.kacheln;
  if (!Array.isArray(list)) {
    warn('keine Liste „kacheln“ – die Seite bleibt automatisch angeordnet.');
    return undefined;
  }
  const key = page === 'archiv' ? 'album' : 'film';
  const tiles: PageTile[] = [];
  const seen = new Set<string>();
  list.forEach((raw, n) => {
    const k = raw as Record<string, unknown> | null;
    if (!k || typeof k !== 'object') return warn(`Kachel ${n + 1} ist keine Kachel – weggelassen.`);
    const id = k[key];
    if (typeof id !== 'string' || !known(id)) return warn(`Kachel ${n + 1}: ${key} „${String(id)}“ gibt es nicht – weggelassen.`);
    if (seen.has(id)) return warn(`Kachel ${n + 1}: „${id}“ steht schon im Layout – weggelassen.`);
    const [x0, y0, b0, h0] = [num(k.x), num(k.y), num(k.b), num(k.h)];
    if (x0 === undefined || y0 === undefined || b0 === undefined || h0 === undefined) {
      return warn(`Kachel ${n + 1}: x, y, b und h müssen Zahlen sein – weggelassen.`);
    }
    const x = clamp(Math.round(x0), 1, GRID_COLS);
    const y = clamp(Math.round(y0), 1, 10000);
    const b = clamp(Math.round(b0), 1, GRID_COLS - x + 1);
    const h = clamp(Math.round(h0), 1, MAX_ROWS);
    const fk = Array.isArray(k.fokus) ? k.fokus : undefined;
    const fx = num(fk?.[0]);
    const fy = num(fk?.[1]);
    const fokus: [number, number] | undefined = fx === undefined || fy === undefined ? undefined : [clamp(fx, 0, 100), clamp(fy, 0, 100)];
    seen.add(id);
    tiles.push({ id, x, y, b, h, bild: page === 'archiv' && typeof k.bild === 'string' ? k.bild : undefined, fokus, phone: 2 });
  });
  if (!tiles.length) {
    warn('keine gültige Kachel übrig – die Seite bleibt automatisch angeordnet.');
    return undefined;
  }
  tiles.sort((a, b) => a.y - b.y || a.x - b.x);
  // Handy wie bei den Mappen: b ≥ 6 volle Breite, schmalere paarweise (eine übrig bleibende volle Breite)
  let run: PageTile[] = [];
  const flush = () => {
    run.forEach((t, i) => {
      t.phone = i % 2 === 0 && i === run.length - 1 ? 2 : 1;
    });
    run = [];
  };
  for (const t of tiles) {
    if (t.b >= 6) {
      flush();
      t.phone = 2;
    } else run.push(t);
  }
  flush();
  return tiles;
}

/** Bildbreite (vw) für `sizes` einer Seiten-Kachel: Computer b/12 der Inhaltsbreite, Handy volle oder halbe Breite */
export const pageTileSizes = (t: PageTile) => `(max-width: 699.98px) ${t.phone === 2 ? 92 : 45}vw, ${round((t.b / GRID_COLS) * CONTENT_VW)}vw`;
