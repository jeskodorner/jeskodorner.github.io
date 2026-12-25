/** Menüpunkte – gemeinsam für die weiße Leiste (Desktop), das blaue Menü (Handy) und die Startseite. */
import { getCollection } from 'astro:content';
import { useTranslations } from '../i18n';
import { getFilmGalleries } from './galleries';

export interface NavLink {
  href: string;
  label: string;
  /** Pfad-Anfänge, bei denen der Punkt als „aktuell“ gilt; mit „!“ davor: gilt dort nicht */
  match: string[];
}

export async function navLinks(): Promise<NavLink[]> {
  const t = useTranslations();
  const hasFilms = (await getCollection('films')).length > 0;
  // Videogalerien liegen unter /galerien/, gehören im Menü aber zu „Film“
  const clips = (await getFilmGalleries()).map((g) => g.url);
  return [
    { href: '/portfolio/', label: t.nav.selected, match: ['/portfolio/'] },
    { href: '/galerien/', label: t.nav.galleries, match: ['/galerien/', ...clips.map((u) => `!${u}`)] },
    ...(hasFilms ? [{ href: '/film/', label: t.nav.film, match: ['/film/', ...clips] }] : []),
    { href: '/ueber-mich/', label: t.nav.about, match: ['/ueber-mich/'] },
    { href: '/kontakt/', label: t.nav.contact, match: ['/kontakt/'] },
  ];
}

export const isCurrent = (path: string, match: string[]) =>
  match.some((m) => path.startsWith(m)) && !match.some((m) => m.startsWith('!') && path.startsWith(m.slice(1)));
