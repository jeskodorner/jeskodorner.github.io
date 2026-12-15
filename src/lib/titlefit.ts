// Breite des längsten Worts eines Titels in Climate Crisis, in Schrifthöhen („em“) – beim Bauen aus der Schriftdatei
// gerechnet. Damit wird ein Titel höchstens so groß gesetzt, dass sein längstes Wort in die Zeile passt: seit
// 13.12.2026 stehen die Titel in Großbuchstaben, und „FUSSBALLTRIKOT“ wurde sonst mitten im Wort getrennt.
// Seit 13.12.2026 (Jeskos Wunsch „gleiche Schriften immer gleich groß“) zählt nicht mehr der einzelne Titel, sondern
// das breiteste Wort ALLER Titel einer Art (widestWordEm) – so haben alle Titel dieser Art dieselbe Größe.
import fs from 'node:fs';
import path from 'node:path';
import { create, type Font } from 'fontkitten';
import { tidyTitle } from './text';

let font: Font | undefined;
const getFont = (): Font =>
  (font ??= create(fs.readFileSync(path.join(process.cwd(), 'src/assets/fonts/climate-crisis-latin-variable.woff2'))) as Font);

/** size-adjust der Familie „Climate Crisis Titel“ (src/styles/fonts.css) */
const SIZE_ADJUST = 0.64;

/** Die drei Schmelzstufen aus src/styles/melt.css (:root) – bei Änderungen dort hier mitziehen */
export const MELT = { name: 0.4, head: 0.65, small: 0.85 } as const;

/** Buchstabenabstand in em bei Schmelzgrad `melt`: --melt-track-base + melt × --melt-track (melt.css: -0,03em + melt × -0,09em) */
export const trackEm = (melt: number) => -0.03 - melt * 0.09;

// Zur Breite bei YEAR = 1979 + melt × 56: fontkitten könnte mit getVariation({ YEAR }) die geschmolzene Instanz messen,
// doch das scheitert bei dieser WOFF2-Datei (Fehler in fontkitten beim Entpacken zusammengesetzter Glyphen). Gemessen
// wird deshalb die Standard-Instanz (YEAR 1979, die breiteste: mit dem Schmelzen werden die Buchstaben schmaler) – das
// ist zur sicheren Seite hin gerundet; die echte Enge der Stufe fließt über den Buchstabenabstand ein.

/** F vor einem Buchstaben mit geradem linken Strich – wie .kern-open im Skript in BaseLayout.astro (Großbuchstaben) */
const KERN_PAIR = /F(?=[BDEFHIKLMNPRUÜ])/gu;

/** Merker: „melt|Wort“ → Breite in em (Schrift und Rechnung sind je Lauf gleich) */
const cache = new Map<string, number>();

/** Breite eines Worts (Großbuchstaben) in em: Σ Vorschub × size-adjust + Abstand × Zeichenzahl */
function wordEm(word: string, melt: number): number {
  const key = `${melt}|${word}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const f = getFont();
  const gs = f.glyphsForString(word);
  const em = gs.reduce((a, g) => a + g.advanceWidth / f.unitsPerEm, 0) * SIZE_ADJUST + trackEm(melt) * gs.length;
  // F vor geradem Strich bekommt 0,02em + 1px Luft (.kern-open in melt.css); der 1px (und .kern-px) steckt im Spielraum
  // der Rechnung (gemessen wird die breitere ungeschmolzene Form, rund 3 % zu breit)
  const pairs = word.match(KERN_PAIR)?.length ?? 0;
  return cacheSet(key, em + 0.02 * pairs);
}
const cacheSet = (key: string, em: number) => {
  cache.set(key, em);
  return em;
};

/** Unteilbare Einheiten eines Titels: getrennt nur an normalen Leerzeichen und Umbrüchen; die geschützten Leerzeichen aus
 *  tidyTitle („Kunst –“, „x Hilda“) halten Einheiten zusammen, genau wie im Browser */
const wordsOf = (title: string) =>
  tidyTitle(title)
    .toLocaleUpperCase('de-DE')
    .split(/[ \t\r\n]+/)
    .filter(Boolean);

/** Breite des längsten Worts (Großbuchstaben) in em der Seite bei Schmelzgrad `melt` */
export function longestWordEm(title = '', melt: number = MELT.small): number {
  let max = 0;
  for (const w of wordsOf(title)) max = Math.max(max, wordEm(w, melt));
  return Math.round(max * 1000) / 1000;
}

/** Breite des breitesten Worts aller Titel (ein gemeinsames --lw für alle Titel einer Art) */
export function widestWordEm(titles: string[], melt: number = MELT.small): number {
  let max = 0;
  for (const t of titles) max = Math.max(max, longestWordEm(t, melt));
  return max;
}
