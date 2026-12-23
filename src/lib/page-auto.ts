/**
 * Startpunkt für den Layout-Editor (/gestalten/) bei Archiv und Film: die jetzige automatische Anordnung der Seite
 * (gleich hohe, randvolle Reihen, scripts/justify-layout.js) auf das 12er-Raster umgerechnet (Format: lib/layout.ts).
 * Die Seiten rechnen die Reihen erst im Browser aus; hier eine Näherung für einen Computer-Bildschirm von 1440 px:
 * Reihen mit Zielhöhe füllen, Breiten nach Seitenverhältnis auf ganze Spalten verteilen (größter Rest, mindestens 2),
 * Höhe = Bildhöhe der Reihe in Zellen + Platz für die Beschriftung. Ganzbreite Karten (Archiv) stehen allein.
 */

import { OLD_COLS as COLS } from './raster';
/** Breite des Seiteninhalts bei 1440 px (Näherung, ohne Seitenrand) */
const W = 1224;

export interface PageCard {
  id: string;
  /** Seitenverhältnis des Vorschaubilds */
  ratio: number;
  /** Ganzbreite Karte allein in ihrer Reihe (Archiv) */
  wide?: boolean;
}

export interface RowGroup {
  cards: PageCard[];
  /** Zielhöhe einer Reihe in Pixeln (bei 1440 px) */
  row: number;
}

/** Archiv: Rhythmus der ganzbreiten Querformate, genau wie in pages/galerien/index.astro (7, 5, 9, 6, 8 Karten dazwischen) */
export function wideIds(rest: { id: string; ratio: number }[]): Set<string> {
  const GAPS = [7, 5, 9, 6, 8];
  const out = new Set<string>();
  let last = -1;
  for (let k = 0; ; k++) {
    let j = last + GAPS[k % GAPS.length]! + 1;
    while (j < rest.length - 1 && rest[j]!.ratio < 1.25) j++;
    if (j >= rest.length - 1) break;
    out.add(rest[j]!.id);
    last = j;
  }
  return out;
}

/** Ganze Zahlen (Summe `total`, je mindestens `min`) im Verhältnis `weights` – größter Rest */
function split(weights: number[], total: number, min: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (w / sum) * total);
  const out = raw.map((r) => Math.max(min, Math.floor(r)));
  let left = total - out.reduce((a, b) => a + b, 0);
  while (left !== 0) {
    let j = 0;
    for (let i = 1; i < out.length; i++) {
      const di = raw[i]! - out[i]!;
      const dj = raw[j]! - out[j]!;
      if (left > 0 ? di > dj : out[i]! > min && (out[j]! <= min || di < dj)) j = i;
    }
    out[j]! += left > 0 ? 1 : -1;
    left += left > 0 ? -1 : 1;
    if (left < 0 && out.every((n) => n <= min)) break;
  }
  return out;
}

/** Reihen bilden: Karten aufnehmen, bis die Reihe (Breite W) nur noch so hoch wie das Ziel ist; die Zahl nehmen, bei der
 *  die Höhe dem Ziel näher liegt */
function rows(cards: PageCard[], row: number): PageCard[][] {
  const out: PageCard[][] = [];
  let cur: PageCard[] = [];
  let sum = 0;
  const flush = () => {
    if (cur.length) out.push(cur);
    cur = [];
    sum = 0;
  };
  for (const c of cards) {
    if (c.wide) {
      flush();
      out.push([c]);
      continue;
    }
    cur.push(c);
    sum += c.ratio;
    if (cur.length >= 6 || W / sum <= row) {
      if (cur.length > 1) {
        const without = W / (sum - c.ratio);
        if (Math.abs(Math.log(W / sum / row)) > Math.abs(Math.log(without / row))) {
          cur.pop();
          flush();
          cur = [c];
          sum = c.ratio;
          continue;
        }
      }
      flush();
    }
  }
  flush();
  return out;
}

/** Die Näherung rechnet grob in 12er-Kästchen (Datei ohne "spalten", wird beim Lesen umgerechnet) */
/** Kacheln (nach Seitenart `key`: Archiv „album“, Film „film“); `cap` = Platz der Beschriftung in Zellen */
export function pageAutoLayout(groups: RowGroup[], key: 'album' | 'film', cap: number) {
  const kacheln: Record<string, unknown>[] = [];
  let y = 1;
  for (const g of groups) {
    for (const r of rows(g.cards, g.row)) {
      const sum = r.reduce((a, c) => a + c.ratio, 0);
      if (r.length === 1) {
        const c = r[0]!;
        const h = Math.min(9, Math.max(3, Math.round(COLS / c.ratio))) + cap;
        const b = c.wide ? COLS : Math.min(COLS, Math.max(4, Math.round(c.ratio * (h - cap))));
        kacheln.push({ [key]: c.id, x: 1, y, b, h });
        y += h;
        continue;
      }
      const widths = split(r.map((c) => c.ratio), COLS, 2);
      const h = Math.min(9, Math.max(3, Math.round(COLS / sum))) + cap;
      let x = 1;
      r.forEach((c, i) => {
        kacheln.push({ [key]: c.id, x, y, b: widths[i]!, h });
        x += widths[i]!;
      });
      y += h;
    }
  }
  return { version: 1 as const, kacheln };
}
