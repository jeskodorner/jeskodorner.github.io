/**
 * Welche Seite welche Vorschaukarte fürs Teilen bekommt (Aussehen: og.ts, Bilddateien: src/pages/og/[...card].jpg.ts).
 *
 * Seit 25.12.2026 zeigt die Karte immer das Vorschaubild, das auch auf der Website zu sehen ist: bei Alben das Bild samt Ausschnitt
 * aus dem Archiv (auch wenn es unter /gestalten/ nur dort geändert wurde), bei Filmen das Bild der Filmübersicht. An der Adresse
 * hängt eine Kennung (?v=…), die sich mit Foto, Ausschnitt oder Titel ändert – sonst zeigen WhatsApp & Co. weiter ihr altes Bild.
 */
import { createHash } from 'node:crypto';
import portrait from '../assets/portrait.jpg';
import { useTranslations } from '../i18n';
import { getFilms, filmPreview } from './films';
import { getAllGalleries, getPublicGalleries } from './galleries';
import { archivBilder } from './layout';
import { OG_H, OG_W, type Card } from './og';
import { getSelectedWorks } from './showroom';

/** Hochzählen, wenn sich das Aussehen der Karten ändert (og.ts), damit alle neu geladen werden */
const STAND = 1;

type SeitenKarte = Card & { alt?: string };

async function load(): Promise<Map<string, SeitenKarte>> {
  const t = useTranslations();
  const work = (await getSelectedWorks())[0]?.image;
  const publicGalleries = await getPublicGalleries();
  const archiv = archivBilder(publicGalleries);
  const films = (await getFilms()).map((f) => ({ f, bild: filmPreview(f) }));
  const film = films.find((x) => x.bild)?.bild;

  const album = (g: (typeof publicGalleries)[number]) => {
    const { img, pos } = archiv.get(g.folder) ?? { img: g.cover, pos: g.cover.focus };
    return { photo: { src: img.src, focus: pos }, alt: img.alt };
  };
  const vomWerk = work && { photo: { src: work.src, focus: work.focus }, alt: work.alt };

  const cards: SeitenKarte[] = [
    { key: 'start', title: 'Fotografie', ...vomWerk },
    { key: 'portfolio', title: t.selected.title, ...vomWerk },
    { key: 'galerie', title: t.galleries.title, ...(publicGalleries[0] && album(publicGalleries[0])) },
    { key: 'film', title: t.film.title, photo: film && { src: film.src }, alt: film?.alt },
    { key: 'ueber-mich', title: t.about.title, photo: { src: portrait } },
    { key: 'kontakt', title: t.contact.title },
    { key: 'impressum', title: 'Impressum' },
    { key: 'datenschutz', title: 'Datenschutz' },
    { key: 'album-code', title: t.hqAlbum.title },
    ...(await getAllGalleries()).map((g) => ({ key: `album/${g.slug}`, title: g.title.replace(/\s*\n\s*/g, ' '), ...album(g) })),
    ...films.map(({ f, bild }) => ({ key: `film/${f.id}`, title: f.data.title, photo: bild && { src: bild.src }, alt: bild?.alt })),
  ];
  return new Map(cards.map((c) => [c.key, c]));
}

let cache: Promise<Map<string, SeitenKarte>> | undefined;
export const getCards = () => (import.meta.env.PROD ? (cache ??= load()) : load());

/** Angaben zur Karte einer Seite (für og:image); `alt` nur, wenn es nicht die Bildbeschreibung des Fotos sein soll */
export async function cardImage(key: string, alt?: string) {
  const card = (await getCards()).get(key);
  if (!card) throw new Error(`Vorschaukarte „${key}“ gibt es nicht (src/lib/og-cards.ts).`);
  const v = createHash('md5')
    .update(JSON.stringify([STAND, card.title, card.photo?.src.src, card.photo?.focus]))
    .digest('hex')
    .slice(0, 8);
  return { url: `/og/${key}.jpg?v=${v}`, width: OG_W, height: OG_H, alt: alt ?? card.alt };
}
