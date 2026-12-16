// Gemeinsames --lw je Titelart (seit 13.12.2026): das breiteste Wort ALLER Titel dieser Art, damit alle Titel einer Art
// dieselbe Schriftgröße haben (Jeskos Wunsch „gleiche Schriften immer gleich groß“). Rechnung: src/lib/titlefit.ts.
import { getAllGalleries, getPublicGalleries } from './galleries';
import { getFilms, filmPreview } from './films';
import { getMappen } from './mappe';
import { MELT, widestWordEm } from './titlefit';

/** Titel der Mappen (Portfolio): eigener Name, sonst der Name des Albums. Zählen weiter für die Größe der Seitentitel mit,
 *  damit sich nach dem Wegfall der Mappen-Seiten (16.12.2026) nichts an den Schriftgrößen ändert. */
const mappeTitles = async () => (await getMappen()).map((m) => m.name ?? m.gallery.title);

/** Archiv-Karten (Stufe klein): breitestes Wort aller öffentlichen Galerietitel */
export const galleryCardLw = async () => widestWordEm((await getPublicGalleries()).map((g) => g.title), MELT.small);

/** Nächstes/Vorheriges auf Albumseiten (Stufe klein) */
export const galleryNeighbourLw = galleryCardLw;

/** Nächster/Vorheriger Film (Stufe klein) */
export const filmNeighbourLw = async () => widestWordEm((await getFilms()).map((f) => f.data.title), MELT.small);

/** Seitentitel (h1, Stufe Überschrift) auf Album-, Mappen- und Filmseiten: breitestes Wort aller Galerie- (auch nicht
 *  gelistete), Mappen- und Filmtitel */
export const pageTitleLw = async () =>
  widestWordEm(
    [...(await getAllGalleries()).map((g) => g.title), ...(await mappeTitles()), ...(await getFilms()).map((f) => f.data.title)],
    MELT.head,
  );

// Größtes Seitenverhältnis der Vorschaubilder je Liste (Nachbar-Links): so viel Breite nimmt das breiteste Bild dem Titel
// im ungünstigsten Fall (NeighbourNav.astro). Auf eine Stelle gerundet, nach oben.
const maxRatio = (rs: number[]) => Math.ceil(Math.max(1, ...rs) * 100) / 100;
const ratioOf = (src?: { width: number; height: number }) => (src ? [src.width / src.height] : []);

export const galleryNeighbourRatio = async () => maxRatio((await getPublicGalleries()).flatMap((g) => ratioOf(g.cover.src)));
export const filmNeighbourRatio = async () => maxRatio((await getFilms()).flatMap((f) => ratioOf(filmPreview(f)?.src)));
