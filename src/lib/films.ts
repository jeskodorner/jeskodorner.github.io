/**
 * Filme: Liste, Adressen und Vorschau für die Übersicht /film/ und die Seite je Film /film/<name>/.
 * <name> ist der Dateiname in src/content/films/ ohne .md.
 */
import { getCollection, type CollectionEntry } from 'astro:content';
import { linkHtml, noPlaceholder, plainText, repairMdLinks } from './text';

export type Film = CollectionEntry<'films'>;

/** Alle Filme nach Jahren, neueste zuerst (seit 25.12.2026); im selben Jahr zählt das Feld `order`. Ohne Jahr: ganz vorne */
export async function getFilms(): Promise<Film[]> {
  return (await getCollection('films')).sort(
    (a, b) => (b.data.year ?? 9999) - (a.data.year ?? 9999) || a.data.order - b.data.order,
  );
}

export const filmUrl = (f: Film) => `/film/${f.id}/`;

/** Bildbeschreibung mit Automatik (seit 09.12.2026): die eigene, sonst eine grobe Standard-Beschreibung wie
 *  „Plakat zum Film „Titel““ – so hat jedes Bild eine, auch frisch im CMS hochgeladene. */
export function filmAlt(f: Film, kind: 'poster' | 'still' | 'cover'): string {
  const own = String((kind === 'poster' ? f.data.posterAlt : kind === 'cover' ? f.data.coverAlt : f.data.stillAlt) ?? '').trim();
  if (own.length >= 3) return own;
  const title = String(f.data.title).replace(/\s*\n\s*/g, ' ').trim();
  return kind === 'poster' ? `Plakat zum Film „${title}“` : `Standbild aus dem Film „${title}“`;
}

/** Vorschaubild für die Übersicht: Filmplakat (`poster`, Hochformat), sonst eigenes Vorschaubild (`cover`), sonst das
 *  Standbild – jedes in seinem eigenen Format */
export const filmPreview = (f: Film) =>
  f.data.poster
    ? { src: f.data.poster, alt: filmAlt(f, 'poster') }
    : f.data.cover
      ? { src: f.data.cover, alt: filmAlt(f, 'cover') }
      : f.data.still
        ? { src: f.data.still, alt: filmAlt(f, 'still') }
        : undefined;

/** Kurze Hinweise für die Übersicht, z. B. „Trailer · Film auf Anfrage“ (Fotos vom Dreh werden bewusst nicht erwähnt, Wunsch 09.12.2026) */
export function filmTags(f: Film): string[] {
  const tags: string[] = [];
  if (f.data.youtube && f.data.youtubeArt === 'trailer') tags.push('Trailer');
  if (f.data.anfrage) tags.push('Film auf Anfrage');
  return tags;
}

/** Kurztext: `summary`, sonst der erste Absatz des Textes. Links bleiben als [Text](https://…) bzw. <a href> */
function teaserSource(f: Film): string {
  if (f.data.summary) return repairMdLinks(f.data.summary);
  const first = noPlaceholder(f.body).trim().split(/\n\s*\n/)[0] ?? '';
  return repairMdLinks(first)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/^\s*(#+|>)\s*/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\\$/gm, '')
    .replace(/\\([[\]()*_#.!-])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Kurztext als reiner Text (Suchmaschinen, Teilen, Editor); leer = '' */
export const filmTeaser = (f: Film) => plainText(teaserSource(f));
/** Kurztext für die Übersicht, mit Links */
export const filmTeaserHtml = (f: Film) => linkHtml(teaserSource(f));
