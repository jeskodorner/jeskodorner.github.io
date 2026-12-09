/**
 * Filme: Liste, Adressen und Vorschau für die Übersicht /film/ und die Seite je Film /film/<name>/.
 * <name> ist der Dateiname in src/content/films/ ohne .md.
 */
import { getCollection, type CollectionEntry } from 'astro:content';

export type Film = CollectionEntry<'films'>;

/** Alle Filme in der Reihenfolge der Seite (Feld `order`, dann neuere zuerst) */
export async function getFilms(): Promise<Film[]> {
  return (await getCollection('films')).sort(
    (a, b) => a.data.order - b.data.order || (b.data.year ?? 0) - (a.data.year ?? 0),
  );
}

export const filmUrl = (f: Film) => `/film/${f.id}/`;

/** Bildbeschreibung mit Automatik (seit 09.12.2026): die eigene, sonst eine grobe Standard-Beschreibung wie
 *  „Plakat zum Film „Titel““ – so hat jedes Bild eine, auch frisch im CMS hochgeladene. */
export function filmAlt(f: Film, kind: 'poster' | 'still' | 'cover'): string {
  const own = String((kind === 'poster' ? f.data.posterAlt : kind === 'cover' ? f.data.coverAlt : f.data.stillAlt) ?? '').trim();
  if (own.length >= 3 && !/^\[PLATZHALTER\]$/i.test(own)) return own;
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

/** Kurztext für die Übersicht: `summary`, sonst der erste Absatz des Textes (ohne Markdown-Zeichen) */
export function filmTeaser(f: Film): string {
  if (f.data.summary) return f.data.summary;
  const first = (f.body ?? '').trim().split(/\n\s*\n/)[0] ?? '';
  return first
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
