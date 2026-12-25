import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { noPlaceholder } from './lib/text';

/** Optionale manuelle EXIF-Angaben – überschreiben die automatisch ausgelesenen Werte. */
const exifOverride = z
  .object({
    camera: z.string(),
    lens: z.string(),
    aperture: z.union([z.number(), z.string()]),
    shutter: z.string(),
    iso: z.union([z.number(), z.string()]),
    focalLength: z.union([z.number(), z.string()]),
    date: z.coerce.date(),
  })
  .partial()
  .strict();

/** Leere Felder aus dem CMS (Pages CMS schreibt bei leeren Feldern "" oder null) wie „nicht angegeben“ behandeln –
 *  sonst brächen z. B. ein leerer Link oder ein leerer Ausschnitt den Build ab (seit 22.11.2026). */
const empty = (v: unknown) => {
  if (v === null) return undefined;
  // Unfertig-Markierungen (noch nicht geschriebene Texte) zählen wie leer (seit 23.12.2026)
  const t = typeof v === 'string' ? noPlaceholder(v) : v;
  return t === '' ? undefined : t;
};
const opt = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(empty, schema.optional());

const IMAGE_FILE = /^[a-z0-9][a-z0-9._-]*\.(jpe?g|png|webp|avif)$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const galleryImage = z
  .object({
    /** Datei im Unterordner images/ der Galerie: seit 23.11.2026 als Pfad „/alben/<ordner>/images/kueste-01.jpg“ (so
        zeigt das CMS eine Vorschau), früher nur „kueste-01.jpg“ – beides geht, weiter zählt nur der Dateiname */
    file: z.preprocess(
      (v) => (typeof v === 'string' ? v.trim().split('/').pop() : v),
      z.string().regex(IMAGE_FILE, {
        error: 'Ungültiger Dateiname. Erlaubt: Kleinbuchstaben, Ziffern, - _ . und .jpg/.png/.webp/.avif',
      }),
    ),
    /** Beschreibung des Bildinhalts für Screenreader und Suchmaschinen. Leer: seit 23.12.2026 entsteht beim Bauen eine
     *  grobe Standard-Beschreibung (src/lib/galleries.ts) */
    alt: z.preprocess(
      (v) => empty(v) ?? '',
      z
        .string()
        .trim()
        .refine((v) => !/^(todo|tbd|xxx)\b/i.test(v), {
          error: 'Alt-Text ist noch ein Platzhalter (TODO).',
        }),
    ),
    caption: opt(z.string()),
    /** Link zum hochauflösenden Original beim externen Anbieter */
    originalUrl: opt(
      z.url({
        error: 'originalUrl muss eine vollständige URL sein (https://…).',
      }),
    ),
    /** Als Hero-Bild auf der Startseite verwenden */
    hero: z.boolean().default(false),
    /** Wichtigster Bildbereich bei Vollbild-Zuschnitt. Seit 09.12.2026 einfach „x;y“ von -5 bis 5 (auch „x:y“):
     *  x -5 = ganz links, 5 = ganz rechts; y 5 = ganz oben, -5 = ganz unten; „0;0“ = Mitte. Wird intern zu „50% 30%“
     *  (das alte Format geht weiter). Standard: Mitte */
    focus: z.preprocess(
      (v) => {
        const t = String(v ?? '').trim();
        const m = /^(-?\d+(?:[.,]\d+)?)\s*[;:]\s*(-?\d+(?:[.,]\d+)?)$/.exec(t);
        if (!m) return v;
        const clamp = (n: number) => Math.max(-5, Math.min(5, n));
        const x = clamp(Number(m[1].replace(',', '.')));
        const y = clamp(Number(m[2].replace(',', '.')));
        return `${Math.round(50 + x * 10)}% ${Math.round(50 - y * 10)}%`;
      },
      opt(
        z.string().regex(/^\d{1,3}% \d{1,3}%$/, {
          error: 'Ausschnitt bitte als „x;y“ von -5 bis 5 angeben, z. B. „0;3“ (etwas oberhalb der Mitte).',
        }),
      ),
    ),
    exif: opt(exifOverride),
  })
  .strict();

/** Datei eines Videos: nur der Name zählt (ein Pfad davor ist erlaubt) */
const baseFile = (v: unknown) => (typeof v === 'string' ? empty(v.trim().replace(/\?.*$/, '').split('/').pop()) : empty(v));

const albumVideo = z
  .object({
    /** Vimeo-Link (wird zur Nummer, seit 25.12.2026; braucht `poster`) oder MP4 in public/videos/ (der Editor /gestalten/ verkleinert Videos und entfernt den Ort, seit 23.12.2026) */
    datei: z.preprocess(
      baseFile,
      z.string().regex(/^([\w.-]+\.mp4|\d{6,})$/, { error: 'Video: Dateiname einer MP4 in public/videos/ (ohne Leerzeichen) oder ein Link wie https://vimeo.com/123456789.' }),
    ),
    /** Standbild in src/assets/videos/ */
    poster: z.preprocess(baseFile, z.string().regex(/^[\w.-]+\.(jpe?g|png|webp)$/i).optional()),
    alt: z.preprocess((v) => empty(v) ?? '', z.string().trim()),
    /** Hat Ton */
    ton: z.preprocess((v) => empty(v) ?? false, z.boolean()),
    /** So viele Fotos stehen davor; ohne Angabe am Ende */
    nach: opt(z.number().int().min(0)),
    /** Auch im Portfolio als Videokachel */
    portfolio: z.preprocess((v) => empty(v) ?? false, z.boolean()),
  })
  .strict()
  // Als Kachel im Portfolio laufen nur eigene MP4s
  .transform((v) => (/^\d+$/.test(v.datei) ? { ...v, portfolio: false } : v));

const galleries = defineCollection({
  loader: glob({ pattern: '*/index.md', base: './src/content/galleries' }),
  schema: z
    .object({
      title: z.string().min(1, { error: 'Titel fehlt.' }),
      /** URL-Teil, z. B. "kueste-im-oktober" → /galerien/kueste-im-oktober/ */
      slug: z.string().regex(SLUG, {
        error: 'Slug darf nur Kleinbuchstaben, Ziffern und Bindestriche enthalten.',
      }),
      date: z.coerce.date({
        error: 'Datum fehlt oder ist ungültig (Format: 2026-10-22).',
      }),
      location: opt(z.string()),
      /** Kurzbeschreibung (Kacheln, Suchmaschinen, Vorschau beim Teilen); darf leer sein */
      description: z.preprocess((v) => empty(v) ?? '', z.string()),
      /** Dateiname des Titelbilds; leer = erstes Bild */
      cover: opt(z.string()),
      /** Fotos der „Mappe“ (Vorschau im Portfolio, nur Alben aus dem Portfolio), Dateinamen in Reihenfolge.
       *  Leer = das Portfolio-Foto und bis zu 7 weitere, gleichmäßig über das Album verteilt. */
      mappe: opt(z.array(z.string())),
      /** Video für die Mappe (Dateiname einer MP4 in public/videos/): läuft dort oben über die volle Breite ohne Ton
       *  in Schleife, darunter die Fotos. Gehört nur zur Mappe – nicht in den Bereich „Film“ (seit 22.11.2026). */
      mappeVideo: opt(
        z.string().regex(/^[\w.-]+\.mp4$/, {
          error: 'mappeVideo: nur der Dateiname einer MP4 in public/videos/, ohne Leerzeichen.',
        }),
      ),
      /** Galeriefarbe der Galerie. Ohne Angabe wird automatisch durchgewechselt. */
      color: opt(z.enum(['blue', 'orange', 'green', 'cream'])),
      visibility: z.enum(['public', 'unlisted']).default('public'),
      /** EXIF-Daten in Lightbox und Bildseite zeigen */
      showExif: z.boolean().default(true),
      downloadUrl: opt(
        z.url({
          error: 'downloadUrl muss eine vollständige URL sein (https://…).',
        }),
      ),
      downloadSize: opt(z.string()),
      downloadFormat: opt(z.string()),
      /** Hinweiszeile, z. B. Nutzungsrechte, Gültigkeit, Passworthinweis */
      downloadNote: opt(z.string()),
      /**
       * Kasten „Ganzes Album anfordern“ (Code per E-Mail anfordern). Standard seit 22.11.2026: aus; nur wo eingeschaltet.
       * Mit downloadUrl erscheint zusätzlich „Album öffnen“ – das Passwort setzt du beim Anbieter, nie hier.
       */
      albumRequest: opt(z.boolean()),
      /** CMS „Neue Fotos hinzufügen“ (seit 09.12.2026): hochgeladene Fotos, die GitHub beim Bauen ins Album aufnimmt
       *  (scripts/fix-album-photos.mjs) – danach ist das Feld wieder leer */
      neueFotos: z.preprocess(empty, z.union([z.string(), z.array(z.string())]).optional()),
      /** Themen für den Filter im Archiv (seit 12.12.2026), mehrere möglich; Namen und Reihenfolge in src/lib/themen.ts */
      themen: z.preprocess(empty, z.array(z.enum(['portraits-mode', 'events-auftraege', 'reisen', 'street'])).default([])),
      /** In der Galerie-Übersicht groß und vorne (CMS: „Groß in der Galerie zeigen“, seit 06.12.2026) */
      gross: opt(z.boolean()),
      /** Sammelalbum für Einzelfotos, die in kein Album passen (seit 10.12.2026, Album „Einzelfotos“): steht immer
       *  am Ende der Galerie, neueste Fotos zuerst (nach Aufnahmedatum), jedes Foto zeigt in der Großansicht Monat
       *  und Jahr (plus eigene Bildunterschrift, z. B. den Ort). Darf leer sein – dann erscheint es nicht. */
      sammlung: opt(z.boolean()),
      /** Datum (Monat und Jahr) zeigen (seit 10.12.2026, CMS „Datum anzeigen“). Aus für Alben, die über längere Zeit
       *  entstanden sind; sortiert wird trotzdem nach dem Datum. Ohne Angabe: an */
      datumZeigen: opt(z.boolean()),
      /** Videogalerie (seit 25.12.2026): steht als letzte Kachel auf der Filmseite statt im Archiv und Portfolio. Das
       *  Titelbild erscheint nur dort, nicht noch einmal zwischen den Clips */
      beiFilm: opt(z.boolean()),
      /** Eigener Teilen-Text; {title} und {url} werden ersetzt */
      shareText: opt(z.string()),
      /** Portfolio (seit 22.11.2026 im Album statt in startseite.md): Schalter „Im Portfolio anzeigen“, Vorschaufoto
       *  (zugleich Titelbild des Albums), Fotos der Mappe, eigener Name und Beschreibung der Mappe. Fotos als Dateiname
       *  oder als Pfad aus dem CMS („/alben/<ordner>/images/<datei>“). */
      portfolio: opt(
        z
          .object({
            zeigen: z.preprocess(empty, z.boolean().default(false)),
            /** Vorschaufoto auch in der Diashow der Startseite (seit 24.11.2026; ohne Angabe: ja) */
            startseite: z.preprocess(empty, z.boolean().default(true)),
            vorschau: opt(z.string()),
            fotos: opt(z.array(z.string())),
            /** Große Fotos mit Vorrang (seit 13.12.2026): stehen im Portfolio oben bei den großen Fotos und werden
             *  größer gezeigt; fehlt eins in `fotos`, kommt es dazu. Form wie `fotos`. */
            gross: opt(z.array(z.string())),
            name: opt(z.string()),
            beschreibung: opt(z.string()),
          })
          .strict(),
      ),
      images: z.preprocess(empty, z.array(galleryImage).default([])),
      /** Videos zwischen den Fotos (seit 23.12.2026) */
      videos: z.preprocess(empty, z.array(albumVideo).default([])),
    })
    .strict()
    .superRefine((g, ctx) => {
      if (!g.images.length && !g.sammlung) ctx.addIssue({ code: 'custom', path: ['images'], message: 'Die Galerie braucht mindestens ein Bild.' });
      if (g.visibility === 'unlisted' && !/-[a-z0-9]{6,}$/.test(g.slug)) {
        ctx.addIssue({
          code: 'custom',
          path: ['slug'],
          message:
            'Unlisted-Galerien brauchen einen zufälligen Anteil im Slug (z. B. "hochzeit-x7k2p9"). Tipp: npm run new-gallery -- "Name" --unlisted',
        });
      }
      const files = g.images.map((i) => i.file);
      // Titelbild als Dateiname oder als Pfad aus dem CMS („/alben/<ordner>/images/<datei>“)
      const coverFile = g.cover?.split('/').pop();
      if (coverFile && !files.includes(coverFile)) {
        ctx.addIssue({
          code: 'custom',
          path: ['cover'],
          message: `Titelbild "${g.cover}" steht nicht in der Bildliste.`,
        });
      }
      const dupes = files.filter((f, i) => files.indexOf(f) !== i);
      if (dupes.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['images'],
          message: `Doppelte Bilder in der Liste: ${[...new Set(dupes)].join(', ')}`,
        });
      }
    }),
});

/** YouTube-ID aus einem Link oder einer reinen ID holen (youtu.be/…, youtube.com/watch?v=…, /shorts/…, /embed/…) */
function youtubeId(input: string): string | undefined {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/);
  return m?.[1];
}

/** Vimeo-Link (vimeo.com/123, player.vimeo.com/video/123, nicht gelistet: vimeo.com/123/abc oder ?h=abc) → „123“ bzw. „123/abc“ */
function vimeoId(input: string): string | undefined {
  const m = input.trim().match(/^(?:https?:\/\/)?(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d+)(?:\/([0-9a-f]+))?(?:\?(.*))?$/i);
  if (!m) return undefined;
  const hash = m[2] ?? new URLSearchParams(m[3] ?? '').get('h') ?? '';
  return /^[0-9a-f]+$/i.test(hash) ? `${m[1]}/${hash}` : m[1];
}

const films = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/films' }),
  schema: ({ image }) =>
    z
      .object({
        title: z.string(),
        year: opt(z.coerce.number().int()),
        /** z. B. ["Kamera", "Schnitt"] */
        roles: z.preprocess(empty, z.array(z.string()).default([])),
        format: opt(z.string()),
        runtime: opt(z.string()),
        director: opt(z.string()),
        /** YouTube-Link oder -ID – wird datensparsam per Zwei-Klick eingebettet */
        youtube: opt(
          z
            .string()
            .refine((v) => Boolean(youtubeId(v)), {
              error: 'youtube: Link oder ID nicht erkannt (z. B. https://youtu.be/abc123XYZ_-).',
            })
            .transform((v) => youtubeId(v)!),
        ),
        /** Vimeo-Link statt YouTube (seit 25.12.2026), genauso per Zwei-Klick; stehen beide da, gilt YouTube */
        vimeo: opt(
          z
            .string()
            .refine((v) => Boolean(vimeoId(v)), { error: 'vimeo: Link nicht erkannt (z. B. https://vimeo.com/123456789).' })
            .transform((v) => vimeoId(v)!),
        ),
        /** Was hinter dem YouTube-Link steckt: der ganze Film oder nur ein Trailer (seit 06.12.2026) */
        youtubeArt: z.preprocess(empty, z.enum(['film', 'trailer']).default('film')),
        /** Der Film kann angefragt werden: Knopf „Film anfragen“ (E-Mail) auf der Seite des Films */
        anfrage: opt(z.boolean()),
        /** Filmplakat im Hochformat (Übersicht und Seite des Films) */
        poster: opt(image()),
        posterAlt: opt(z.string().trim()),
        /** Fotos vom Dreh („Hinter den Kulissen“) unter dem Film, mit Großansicht. Im CMS seit 06.12.2026 einfach eine
         *  Liste von Fotos (mehrere auf einmal auswählen); die Bildbeschreibung ist dann automatisch „Foto vom Dreh zu
         *  „Titel““. Mit eigener Beschreibung geht auch { bild, alt } (von Hand in der Datei). */
        bts: z.preprocess(
          empty,
          z
            .array(
              z.union([
                image(),
                z.object({
                  bild: image(),
                  alt: opt(z.string().trim()),
                }),
              ]),
            )
            .default([]),
        ),
        /** Standbild im Player auf der Seite des Films (vor dem Klick auf „Abspielen“). Ohne Standbild: farbige
         *  Fläche mit Titel */
        still: opt(image()),
        stillAlt: opt(z.string().trim()),
        /** Eigenes Vorschaubild für die Übersicht /film/ (optional, z. B. extra hochgeladen). Ohne: das Standbild */
        cover: opt(image()),
        coverAlt: opt(z.string().trim()),
        /** Kurzer Text für die Übersicht (optional). Ohne: der erste Absatz des Textes */
        summary: opt(z.string().trim()),
        /** Farbe der Vorschau ohne Standbild */
        color: opt(z.enum(['blue', 'orange', 'green', 'cream'])),
        /** Eigenes Video statt YouTube: Dateiname einer MP4 in public/videos/ (z. B. "dollgow-neujahr-2025.mp4"). Läuft
         *  ohne Ton in Schleife wie ein bewegtes Foto (src/components/LoopVideo.astro). Unter 50 MB halten (GitHub). */
        video: opt(
          z.string().regex(/^[\w.-]+\.mp4$/, {
            error: 'video: nur der Dateiname einer MP4 in public/videos/, ohne Leerzeichen.',
          }),
        ),
        /** Externer Link, falls kein Video eingebettet wird */
        link: opt(z.url()),
        linkLabel: opt(z.string()),
        festivals: z.preprocess(empty, z.array(z.string()).default([])),
        order: z.preprocess(empty, z.coerce.number().default(0)),
      })
      .strict()
      .superRefine((f, ctx) => {
        // Fehlende Bildbeschreibungen ergänzt filmAlt (src/lib/films.ts)
        if (f.video && !f.still) {
          ctx.addIssue({
            code: 'custom',
            path: ['still'],
            message: 'Zum Video fehlt ein Standbild (still) – es steht in der Übersicht und solange das Video lädt.',
          });
        }
      }),
});

/** Texte einzelner Seiten (Startseite, Über mich) – getrennt vom Code. */
const pages = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/pages' }),
  schema: z
    .object({
      kicker: opt(z.string()),
      /** Startseite „Portfolio“: welche Fotos hängen, mit optionalem eigenem Namen */
      showroom: z.preprocess(
        empty,
        z
          .array(
            z
              .object({
                /** Kurzname des Albums; leer = aus dem Pfad des Vorschaufotos (CMS: „/alben/<ordner>/images/x.jpg“) */
                galerie: opt(z.string()),
                /** Vorschaufoto: Dateiname oder Pfad aus dem CMS */
                bild: opt(z.string()),
                /** Fotos der Mappe (Dateinamen oder Pfade aus dem CMS), in dieser Reihenfolge; leer = automatisch */
                mappe: opt(z.array(z.string())),
                /** Große Fotos mit Vorrang (seit 13.12.2026, wie `portfolio.gross` im Album) */
                gross: opt(z.array(z.string())),
                name: opt(z.string()),
              })
              .strict(),
          )
          .default([]),
      ),
      statement: opt(z.string()),
      note: opt(z.string()),
      aboutTeaser: opt(z.string()),
      lead: opt(z.string()),
      portraitAlt: opt(z.string()),
      stations: z.preprocess(
        empty,
        z
          .array(
            z
              .object({
                year: z.coerce.string(),
                title: z.string(),
                text: opt(z.string()),
              })
              .strict(),
          )
          .default([]),
      ),
      gear: z.preprocess(empty, z.array(z.string()).default([]).transform((a) => a.map(noPlaceholder).filter(Boolean))),
    })
    .strict(),
});

export const collections = { galleries, films, pages };
