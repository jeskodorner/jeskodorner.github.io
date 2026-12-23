/**
 * Automatische Anordnung einer Portfolio-Mappe (ohne eigenes Layout) – gemeinsam für die Portfolio-Seite und den
 * Layout-Editor /gestalten/. Seit 23.12.2026 ein Muster aus muster.ts (vorher: Baum aus arrange.ts mit Streifen); jedes
 * Album bekommt ein zu Anzahl und Formaten passendes Muster, Nachbarn nie dasselbe. Ab 13 Fotos stehen die ersten 9 im
 * Muster, die übrigen in einem Fotokreisel darunter.
 */
import type { Gallery, GalleryImage } from './galleries';
import { mappeImages } from './mappe';
import { isDark, muster, pickMuster, seedOf, type MusterKey } from './muster';
import { COLS } from './raster';

const STRIP_FROM = 13;
const STRIP_HEAD = 9;

/** Eine Mappe im Portfolio: ihr Portfolio-Foto, Foto-Liste und „Große Fotos“ (siehe lib/mappe.ts, lib/showroom.ts) */
export interface AutoWork {
  gallery: Gallery;
  image: GalleryImage;
  mappe?: string[];
  gross?: string[];
}

export interface AutoTile {
  bild?: string;
  kreisel?: string[];
  x: number;
  y: number;
  b: number;
  h: number;
}

/** Fotos der Mappe in der Reihenfolge der Seite: das Portfolio-Foto vorne, dann die großen, dann die übrigen */
function selection({ gallery, image, mappe, gross }: AutoWork): GalleryImage[] {
  const all = mappeImages(gallery, image, mappe, gross);
  let images = all.length > 1 && all[all.length - 1] === image ? [image, ...all.slice(0, -1)] : all;
  const big = new Set(gross ?? []);
  if (big.size && images.length >= 6) {
    const rest = images.filter((img) => img !== image);
    images = [image, ...rest.filter((img) => big.has(img.file)), ...rest.filter((img) => !big.has(img.file))];
  }
  return images;
}

/** Je Portfolio-Eintrag seine automatische Anordnung (in der Reihenfolge des Portfolios, damit Nachbarn verschieden sind) */
export function autoMappen(works: AutoWork[]): { muster: MusterKey; kacheln: AutoTile[] }[] {
  let previous: MusterKey | undefined;
  return works.map((work) => {
    const images = selection(work);
    const big = new Set(work.gross ?? []);
    const items = images.map((i) => ({ id: i.file, ratio: i.src.width / i.src.height, prio: big.has(i.file), dunkel: isDark(i.color) }));
    const head = items.length >= STRIP_FROM ? items.slice(0, STRIP_HEAD) : items;
    const seed = seedOf(work.gallery.folder);
    const key = pickMuster(head, seed, previous);
    previous = key;
    const kacheln: AutoTile[] = muster(key, head, seed).map(({ id, ...pos }) => ({ bild: id, ...pos }));
    if (head.length < items.length) {
      const y = kacheln.reduce((m, t) => Math.max(m, t.y + t.h), 1);
      kacheln.push({ kreisel: items.slice(head.length).map((i) => i.id), x: 1, y, b: COLS, h: 40 });
    }
    return { muster: key, kacheln };
  });
}
