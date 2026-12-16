/**
 * „Mappe“: eine ruhige Übersicht zu einem Album aus dem Portfolio – wenige Fotos, groß, fast ohne Text, unten der
 * Weg ins ganze Album. Die Seite /mappe/<slug>/ gibt es seit 16.12.2026 nicht mehr; das Portfolio verlinkt direkt aufs Album.
 *
 * Welche Fotos: Steht im Album (index.md) eine Liste `mappe:` mit Dateinamen, genau diese in dieser Reihenfolge.
 * Sonst das Foto aus dem Portfolio und dazu bis zu 7 weitere, gleichmäßig über das Album verteilt (kleine Alben: alle
 * Fotos). Das Foto aus dem Portfolio steht nie vorne – man hat es gerade groß gesehen –, sondern am Ende (seit
 * 22.11.2026, Jeskos Wunsch; vorher stand es als erstes).
 * Große Fotos (`portfolio.gross`, seit 13.12.2026): stehen sie nicht in der Liste, kommen sie dazu (vor dem
 * Portfolio-Foto am Ende), damit Portfolio und Mappen-Seite dieselben Fotos zeigen.
 */
import type { Gallery, GalleryImage } from './galleries';
import { getSelectedWorks } from './showroom';

/** So viele Fotos zeigt eine Mappe höchstens (ohne eigene Liste) */
export const MAPPE_SIZE = 8;

/** Adresse einer Arbeit aus dem Portfolio: direkt das Album der Serie (seit 16.12.2026; die eigene Mappen-Seite /mappe/…
 *  gibt es nicht mehr, alte Adressen leiten weiter) */
export const mappeUrl = (g: Gallery) => g.url;

/** Das Foto aus dem Portfolio nach hinten, falls es vorne stünde */
const leadLast = (imgs: GalleryImage[], lead: GalleryImage) =>
  imgs.length > 1 && imgs[0] === lead ? [...imgs.slice(1), lead] : imgs;

/** Fotos der Mappe: Liste aus dem Portfolio-Eintrag (`own`), sonst `mappe:` im Album, sonst automatisch; große Fotos
 *  (`gross`), die in der Liste fehlen, kommen dazu */
export function mappeImages(g: Gallery, lead: GalleryImage = g.cover, own?: string[], gross?: string[]): GalleryImage[] {
  const find = (file: string, what: string) => {
    const img = g.images.find((i) => i.file === file);
    if (!img) {
      throw new Error(
        `Mappe „${g.slug}“: ${what} „${file}“ gibt es im Album nicht. Möglich: ${g.images.map((i) => i.file).join(', ')}`,
      );
    }
    return img;
  };
  const big = (gross ?? []).map((file) => find(file, 'Großes Foto'));
  const list = own?.length ? own : g.entry.data.mappe;
  if (list?.length) {
    const imgs = list.map((file) => find(file, 'Bild'));
    return leadLast([...imgs, ...big.filter((b) => !imgs.includes(b))], lead);
  }
  const rest = g.images.filter((i) => i !== lead);
  const n = MAPPE_SIZE - 1;
  const picked = rest.length <= n ? rest : Array.from({ length: n }, (_, k) => rest[Math.floor(k * (rest.length / n) + rest.length / n / 2)]!);
  return [...picked, ...big.filter((b) => b !== lead && !picked.includes(b)), lead];
}

/** Alle Mappen: je Album aus dem Portfolio eine, mit dem Foto aus dem Portfolio vorne */
export async function getMappen() {
  const works = await getSelectedWorks();
  // werk: Platz im Portfolio (Sprungziel #werk-<n>) – dorthin führt „Zurück“, wenn man direkt auf der Mappe landet
  const seen = new Map<string, { gallery: Gallery; lead: GalleryImage; mappe?: string[]; gross?: string[]; name?: string; beschreibung?: string; beschreibungHtml?: string; werk: number }>();
  works.forEach((w, i) => {
    if (!seen.has(w.gallery.slug))
      seen.set(w.gallery.slug, { gallery: w.gallery, lead: w.image, mappe: w.mappe, gross: w.gross, name: w.name, beschreibung: w.beschreibung, beschreibungHtml: w.beschreibungHtml, werk: i + 1 });
  });
  return [...seen.values()];
}
