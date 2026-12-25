import { getCollection, getEntry, type CollectionEntry } from 'astro:content';
import { linkHtml, plainText } from './text';
import type { ImageMetadata } from 'astro';
import { site } from '../config/site';
import { fileOf, folderOf as albumFolderOf } from './portfolio-paths';

/** Von `npm run optimize` erzeugte Zusatzdaten pro Bild (meta.json). */
export interface ImageMeta {
  width?: number;
  height?: number;
  color?: string;
  lqip?: string;
  exif?: RawExif;
}

export interface RawExif {
  camera?: string;
  lens?: string;
  aperture?: number | string;
  shutter?: string;
  iso?: number | string;
  focalLength?: number | string;
  date?: string | Date;
}

export interface GalleryImage {
  /** 1-basierte Position in der Galerie (für #bild-3) */
  index: number;
  file: string;
  src: ImageMetadata;
  alt: string;
  caption?: string;
  originalUrl?: string;
  hero: boolean;
  /** Fokuspunkt für Vollbild-Zuschnitt (CSS object-position) */
  focus: string;
  exif: RawExif;
  color: string;
  lqip?: string;
  /** Galerie mit Hash, öffnet das Bild in der Lightbox, z. B. /galerien/kueste/#bild-3 */
  hashUrl: string;
}

export const ROOM_COLORS = ['blue', 'orange', 'green', 'cream'] as const;
export type RoomColor = (typeof ROOM_COLORS)[number];

export interface Gallery {
  id: string;
  /** Farbe der Fläche über dem Album (CSS-Klasse c-<farbe>): ohne Angabe June Bud (grün; seit 21.11.2026 wieder –
   *  am 20.11.2026 kurz hellgrau, solange die Fußzeile grün war; jetzt ist die Fußzeile beige) */
  color: RoomColor;
  folder: string;
  slug: string;
  title: string;
  date: Date;
  location?: string;
  /** Kurzbeschreibung als reiner Text (Teilen, Suchmaschinen) */
  description: string;
  /** Kurzbeschreibung als HTML mit Links ([Text](https://…) oder <a href>) – für die Albumseite */
  descriptionHtml: string;
  visibility: 'public' | 'unlisted';
  isUnlisted: boolean;
  showExif: boolean;
  url: string;
  cover: GalleryImage;
  images: GalleryImage[];
  download?: { url: string; size?: string; format?: string; note?: string };
  /** Kasten „Ganzes Album anfordern“ zeigen */
  albumRequest: boolean;
  /** In der Galerie-Übersicht groß und vorne */
  featured: boolean;
  /** Themen für den Filter im Archiv (Slugs, siehe lib/themen.ts) */
  themen: string[];
  /** Sammelalbum (Einzelfotos): am Ende der Galerie, neueste Fotos zuerst */
  sammlung: boolean;
  /** Monat und Jahr zeigen (Feld `datumZeigen`) */
  showDate: boolean;
  shareText: string;
  /** Videogalerie: ganz unten auf der Filmseite statt im Archiv */
  beiFilm: boolean;
  entry: CollectionEntry<'galleries'>;
}

const imageModules = import.meta.glob<{ default: ImageMetadata }>(
  '/src/content/galleries/*/images/*.{jpg,jpeg,png,webp,avif,JPG,JPEG,PNG,WEBP,AVIF}',
  { eager: true },
);
const metaModules = import.meta.glob<{ default: { images?: Record<string, ImageMeta> } }>(
  '/src/content/galleries/*/meta.json',
  { eager: true },
);

const FALLBACK_COLOR = 'var(--ph)'; // Platzhalterfläche (tokens.css)

const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** Standard-Bildbeschreibung für Fotos ohne eigene */
function fallbackAlt(img: GalleryImage, title: string, location: string | undefined, date: Date) {
  const { width, height } = img.src;
  const parts = [width > height ? 'Querformat' : width === height ? 'quadratisch' : 'Hochformat'];
  if (location) parts.push(location);
  parts.push(`${MONATE[date.getUTCMonth()]} ${date.getUTCFullYear()}`);
  return `${title.replace(/\s*\n\s*/g, ' ').trim()}, Foto ${img.index} – ${parts.join(', ')}`;
}

function folderOf(entry: CollectionEntry<'galleries'>): string {
  // filePath z. B. "src/content/galleries/kueste-im-oktober/index.md"
  const parts = (entry.filePath ?? '').split('/');
  return parts[parts.length - 2] ?? entry.id;
}

export function galleryBasePath(visibility: 'public' | 'unlisted') {
  return visibility === 'unlisted' ? '/g/' : '/galerien/';
}

let cache: Promise<Gallery[]> | undefined;

/** Alle Galerien (öffentlich + unlisted), neueste zuerst. */
export function getAllGalleries(): Promise<Gallery[]> {
  // Im Dev-Server nicht zwischenspeichern, damit Änderungen an index.md sofort sichtbar sind.
  if (!import.meta.env.PROD) return load();
  cache ??= load();
  return cache;
}

async function load(): Promise<Gallery[]> {
  const entries = await getCollection('galleries');
  const seen = new Map<string, string>();
  // Alben aus dem Portfolio: Das Foto aus dem Portfolio (Liste `showroom` in startseite.md, Feld `bild`) ist immer
  // auch das Titelbild des Albums – in der Galerie-Übersicht, im Band oben auf der Albumseite und beim Teilen
  // (seit 22.11.2026, Jeskos Wunsch). Es geht vor `cover:` in index.md. Direkt aus der Liste gelesen (nicht über
  // showroom.ts, das selbst die Alben braucht).
  const showroom = (await getEntry('pages', 'startseite'))?.data.showroom ?? [];
  const portfolioCover = new Map<string, string>();
  for (const s of showroom) {
    const key = s.galerie?.trim() || albumFolderOf(s.bild);
    const bild = fileOf(s.bild);
    if (key && bild && !portfolioCover.has(key)) portfolioCover.set(key, bild);
  }

  const shotDate = (e: RawExif) => {
    const d = e.date ? new Date(e.date) : undefined;
    return d && !Number.isNaN(d.getTime()) ? d : undefined;
  };
  // Leere Sammelalben (Einzelfotos ohne Fotos) erscheinen nicht
  const galleries = entries.filter((e) => e.data.images.length).map((entry) => {
    const d = entry.data;
    const folder = folderOf(entry);
    if (seen.has(d.slug)) {
      throw new Error(
        `Slug "${d.slug}" wird doppelt verwendet (Ordner "${seen.get(d.slug)}" und "${folder}"). Jeder Slug muss eindeutig sein.`,
      );
    }
    seen.set(d.slug, folder);

    const meta = metaModules[`/src/content/galleries/${folder}/meta.json`]?.default?.images ?? {};
    const url = `${galleryBasePath(d.visibility)}${d.slug}/`;

    let images: GalleryImage[] = d.images.map((img, i) => {
      const mod = imageModules[`/src/content/galleries/${folder}/images/${img.file}`];
      if (!mod) {
        throw new Error(
          `Galerie "${d.title}": Bild "images/${img.file}" nicht gefunden (Ordner src/content/galleries/${folder}/images/). ` +
            `Hast du "npm run optimize" ausgeführt oder den Dateinamen falsch geschrieben?`,
        );
      }
      const m = meta[img.file] ?? {};
      const index = i + 1;
      return {
        index,
        file: img.file,
        src: mod.default,
        alt: img.alt,
        caption: img.caption,
        originalUrl: img.originalUrl,
        hero: img.hero,
        // Ausschnitt, wo ein Foto beschnitten wird (Startseite): ohne Angabe bei Hochformaten das obere Drittel, sonst knapp
        // über der Mitte – dort sind meist die Gesichter (seit 23.11.2026; vorher genau mittig, Köpfe wurden abgeschnitten)
        focus: img.focus ?? (mod.default.height > mod.default.width ? '50% 25%' : '50% 40%'),
        exif: { ...(m.exif ?? {}), ...(img.exif ?? {}) },
        color: m.color ?? FALLBACK_COLOR,
        lqip: m.lqip,
        hashUrl: `${url}#bild-${index}`,
      };
    });

    // Sammelalbum (Einzelfotos): neueste Aufnahme zuerst, Monat und Jahr als Bildunterschrift (vor die eigene)
    if (d.sammlung) {
      images = images
        .map((img, i) => ({ img, i, t: shotDate(img.exif)?.getTime() }))
        .sort((a, b) => (b.t ?? -Infinity) - (a.t ?? -Infinity) || b.i - a.i)
        .map(({ img }, i) => {
          const when = shotDate(img.exif);
          const month = when ? `${MONATE[when.getMonth()]} ${when.getFullYear()}` : undefined;
          return {
            ...img,
            index: i + 1,
            hashUrl: `${url}#bild-${i + 1}`,
            caption: [img.caption, month].filter(Boolean).join(', ') || undefined,
          };
        });
    }

    // Ohne Bildbeschreibung: grob wie defaultAlt in scripts/lib/util.mjs („Album, Foto 3 – Querformat, Ort, Monat“)
    images = images.map((img) => (img.alt.length >= 3 ? img : { ...img, alt: fallbackAlt(img, d.title, d.location, shotDate(img.exif) ?? d.date) }));

    const fromPortfolio = (d.portfolio?.zeigen ? fileOf(d.portfolio.vorschau) : undefined) ?? portfolioCover.get(d.slug) ?? portfolioCover.get(folder);
    const cover =
      (fromPortfolio && images.find((i) => i.file === fromPortfolio)) ||
      (d.cover && images.find((i) => i.file === fileOf(d.cover))) ||
      images[0]!;

    return {
      id: entry.id,
      folder,
      slug: d.slug,
      title: d.title,
      // Sammelalbum: Datum der neuesten Aufnahme
      date: (d.sammlung && shotDate(images[0]!.exif)) || d.date,
      location: d.location,
      description: plainText(d.description),
      descriptionHtml: linkHtml(d.description),
      color: d.color ?? 'green',
      visibility: d.visibility,
      isUnlisted: d.visibility === 'unlisted',
      showExif: d.showExif,
      url,
      cover,
      images,
      download: d.downloadUrl
        ? { url: d.downloadUrl, size: d.downloadSize, format: d.downloadFormat, note: d.downloadNote }
        : undefined,
      // Kasten „Ganzes Album anfordern“: seit 22.11.2026 standardmäßig aus, nur wo eingeschaltet (z. B. CC DS-Kurs)
      albumRequest: d.albumRequest ?? false,
      featured: d.gross ?? false,
      themen: d.themen,
      sammlung: d.sammlung ?? false,
      showDate: d.datumZeigen ?? true,
      shareText: d.shareText ?? site.shareText,
      beiFilm: d.beiFilm ?? false,
      entry,
    } satisfies Gallery;
  });

  // neueste zuerst; Sammelalben (Einzelfotos) immer am Ende
  galleries.sort((a, b) => Number(a.sammlung) - Number(b.sammlung) || b.date.getTime() - a.date.getTime());
  return galleries;
}

/** Nur öffentliche Galerien – für Übersicht, Startseite, Sitemap. Ohne Videogalerien (die stehen bei Film). */
export async function getPublicGalleries() {
  return (await getAllGalleries()).filter((g) => !g.isUnlisted && !g.beiFilm);
}

/** Öffentliche Videogalerien (`beiFilm: true`) – letzte Kacheln der Filmseite */
export async function getFilmGalleries() {
  return (await getAllGalleries()).filter((g) => !g.isUnlisted && g.beiFilm);
}

/** Vorherige/nächste öffentliche Galerie (Unlisted-Galerien haben keine Nachbarn); mit `thema` nur innerhalb des Themas
 *  (ohne Umlauf: am Rand des Themas kein Nachbar). */
export async function getNeighbours(gallery: Gallery, thema?: string) {
  if (gallery.isUnlisted || gallery.beiFilm) return { prev: undefined, next: undefined };
  const list = (await getPublicGalleries()).filter((g) => !thema || g.themen.includes(thema));
  const i = list.findIndex((g) => g.slug === gallery.slug);
  return { prev: list[i - 1], next: list[i + 1] };
}

/** Hero-Bilder für die Startseite. */
export async function getHeroImages() {
  const galleries = await getPublicGalleries();
  const heroes = galleries.flatMap((g) => g.images.filter((i) => i.hero).map((image) => ({ gallery: g, image })));
  if (heroes.length) return heroes;
  const first = galleries[0];
  return first ? [{ gallery: first, image: first.cover }] : [];
}

/** Teilen-Text mit Platzhaltern füllen. */
export function fillShareText(template: string, title: string, url: string) {
  return template.replaceAll('{title}', title).replaceAll('{url}', url);
}

