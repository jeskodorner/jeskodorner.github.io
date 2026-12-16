/**
 * Automatische Anordnung einer Portfolio-Mappe (ohne eigenes Layout) – gemeinsam für die Portfolio-Seite und den
 * Layout-Editor /gestalten/ (seit 16.12.2026). Vorher stand diese Rechnung direkt in pages/portfolio.astro; sie ist
 * unverändert hierher gezogen worden, damit der Editor genau das zeigt, was die Website gerade zeigt.
 *
 * `autoArrange` wählt die Fotos der Mappe und ordnet sie an (Baum aus arrange.ts, ab 6 Fotos oben 3–5 große Fotos und
 * darunter ein Streifen). `autoLayoutJson` rechnet die Anordnung am Computer auf das 12er-Raster des Editors um
 * (Format: lib/layout.ts): Spalten- und Zeilenkanten auf ganze Zellen gerundet (Zellen quadratisch, Abstände vernachlässigt),
 * der Streifen wird ein Fotokreisel 12 × 4 darunter.
 */
import type { Gallery, GalleryImage } from './galleries';
import { mappeImages } from './mappe';
import { best, leafSizes, phoneBlocks, place, splitBig, type Page } from './arrange';

/** Ab so vielen Fotos wird aus der Anordnung ein Karussell (bis 5 Fotos alle auf einmal) */
export const CAROUSEL_FROM = 6;
/** Gewünschtes Seitenverhältnis einer Anordnung am Laptop (Breite füllen, dabei nicht höher als der Bildschirm) */
export const TARGET = 2.1;
/** Näherung der Inhaltsbreite in vw (Seitenrand abgezogen) für `sizes` */
export const CONTENT_VW = 86;

const round = (n: number, d = 1) => Number(n.toFixed(d));

export interface AutoArrangement {
  images: GalleryImage[];
  ratios: number[];
  carousel: boolean;
  desk: Page[];
  strip: number[];
  phone: Page[];
  dSizes: Map<number, string>;
  pSizes: Map<number, string>;
}

/** Eine Mappe im Portfolio: ihr Portfolio-Foto, Foto-Liste und „Große Fotos“ (siehe lib/mappe.ts, lib/showroom.ts) */
export interface AutoWork {
  image: GalleryImage;
  mappe?: string[];
  gross?: string[];
}

export function autoArrange(gallery: Gallery, it: AutoWork): AutoArrangement {
  // Alle Fotos der Mappe (wie auf der Mappen-Seite: eigene Liste oder automatisch), das Portfolio-Foto vorne
  const all = mappeImages(gallery, it.image, it.mappe, it.gross);
  let images = all.length > 1 && all[all.length - 1] === it.image ? [it.image, ...all.slice(0, -1)] : all;
  // Große Fotos (CMS „Große Fotos (Vorrang)“, seit 13.12.2026): ab 6 Fotos stehen sie gleich nach dem Portfolio-Foto,
  // damit sie oben bei den großen Fotos landen (nicht im Streifen); das Portfolio-Foto nie doppelt
  const gross = new Set(it.gross ?? []);
  if (gross.size && images.length >= CAROUSEL_FROM) {
    const rest = images.filter((img) => img !== it.image);
    images = [it.image, ...rest.filter((img) => gross.has(img.file)), ...rest.filter((img) => !gross.has(img.file))];
  }
  // Index der Fotos mit Vorrang (größer zeigen; am Handy allein)
  const prio = new Set(images.flatMap((img, k) => (gross.has(img.file) ? [k] : [])));
  const ratios = images.map((img) => img.src.width / img.src.height);
  const ks = images.map((_, k) => k);
  const carousel = images.length >= CAROUSEL_FROM;
  // Laptop: bis 5 Fotos eine Anordnung über die ganze Breite.
  // Handy: abwechselnd ein großes Foto und zwei kleinere nebeneinander darunter.
  // Große Mappen: oben 3–5 große Fotos, darunter ein Streifen zum Blättern mit den übrigen
  const split = carousel ? splitBig(ratios, TARGET, prio.size ? prio : undefined) : null;
  const desk: Page[] = split ? [split.head] : [{ ks, ...best(ks, ratios, TARGET, prio.size ? prio : undefined) }];
  // Streifen: die übrigen Fotos in einer Reihe, alle gleich hoch und im eigenen Format (ändern beim Blättern nie Größe
  // oder Ausschnitt)
  const strip: number[] = split ? split.rest : [];
  const phone: Page[] = phoneBlocks(split ? split.head.ks : ks, ratios, prio.size ? prio : undefined);
  // sizes je Foto: Anteil an der Breite seiner Anordnung × Breite der Anordnung (Näherung)
  const sizesOf = (pages: Page[], vw: number) => {
    const m = new Map<number, string>();
    for (const p of pages) {
      for (const [k, { w }] of leafSizes(p.lay, ratios)) {
        m.set(k, `${round(w * vw)}vw`);
      }
    }
    return m;
  };
  // Alle Anordnungen füllen immer die Breite (ohne Höhengrenze)
  const dSizes = sizesOf(desk, CONTENT_VW);
  const pSizes = sizesOf(phone, 92);
  // Streifen-Fotos: Höhe wie --strip-h (Laptop 24vw, höchstens 22rem; Handy 58vw) × Seitenverhältnis
  for (const k of strip) {
    const r = ratios[k]!;
    dSizes.set(k, `min(${round(24 * r)}vw, ${Math.round(352 * r)}px)`);
    pSizes.set(k, `${round(58 * r)}vw`);
  }
  return { images, ratios, carousel, desk, strip, phone, dSizes, pSizes };
}

/** Kante (Anteil der Breite) → Zellen; vorher auf 6 Stellen runden, damit gemeinsame Kanten gleich gerundet werden */
const edge = (v: number, cols: number) => Math.round(Math.round(v * cols * 1e6) / 1e6);

/** Die Anordnung am Computer als Layout (Format wie src/data/layouts/<ordner>.json) auf dem 12er-Raster */
export function autoLayoutJson(arr: AutoArrangement): { version: 1; kacheln: Record<string, unknown>[] } {
  const COLS = 12;
  const kacheln: Record<string, unknown>[] = [];
  let bottom = 0;
  for (const page of arr.desk) {
    for (const [k, b] of place(page.lay, arr.ratios)) {
      const x0 = edge(b.x[0], COLS);
      const x1 = Math.max(x0 + 1, edge(b.x[0] + b.w[0], COLS));
      const y0 = edge(b.y[0], COLS);
      const y1 = Math.max(y0 + 1, edge(b.y[0] + b.h[0], COLS));
      kacheln.push({ bild: arr.images[k]!.file, x: x0 + 1, y: y0 + 1, b: x1 - x0, h: y1 - y0 });
      bottom = Math.max(bottom, y1);
    }
  }
  if (arr.strip.length) {
    kacheln.push({ kreisel: arr.strip.map((k) => arr.images[k]!.file), x: 1, y: bottom + 1, b: COLS, h: 4 });
  }
  return { version: 1, kacheln };
}
