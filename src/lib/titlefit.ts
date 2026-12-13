// Breite des längsten Worts eines Titels in Climate Crisis, in Schrifthöhen („em“) – beim Bauen aus der Schriftdatei
// gerechnet. Damit wird ein Kartentitel (Archiv) nur so groß gesetzt, dass sein längstes Wort in die Kachel passt: seit
// 13.12.2026 stehen die Titel in Großbuchstaben, und „FUSSBALLTRIKOT“ wurde sonst mitten im Wort getrennt.
import fs from 'node:fs';
import path from 'node:path';
import { create, type Font } from 'fontkitten';

let font: Font | undefined;
const getFont = (): Font =>
  (font ??= create(fs.readFileSync(path.join(process.cwd(), 'src/assets/fonts/climate-crisis-latin-variable.woff2'))) as Font);

/** size-adjust der Familie „Climate Crisis Titel“ (src/styles/fonts.css) */
const SIZE_ADJUST = 0.64;

/** Breite des längsten Worts (Großbuchstaben) in em der Seite; track = Buchstabenabstand in em */
export function longestWordEm(title = '', track = -0.005): number {
  const f = getFont();
  const words = title.toLocaleUpperCase('de-DE').split(/\s+/).filter(Boolean);
  let max = 0;
  for (const w of words) {
    const gs = f.glyphsForString(w);
    const em = gs.reduce((a, g) => a + g.advanceWidth / f.unitsPerEm, 0) * SIZE_ADJUST + track * gs.length;
    max = Math.max(max, em);
  }
  return Math.round(max * 1000) / 1000;
}
