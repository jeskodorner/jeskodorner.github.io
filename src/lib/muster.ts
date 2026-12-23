/**
 * Automatik (seit 23.12.2026): sechs Muster, die Fotos aufs 120er-Raster legen – gemeinsam für das Portfolio (Alben ohne
 * eigenes Layout) und den Editor /gestalten/. Reine Rechnung, gleicher Startwert = gleiches Ergebnis.
 * Regeln: keine Überlappung; jede Kachel hat (bis auf das Runden auf ganze Schritte) genau das Seitenverhältnis ihres
 * Fotos; Vorrangfotos groß; Reihenfolge bleibt; Weißraum nur dort, wo das Muster ihn vorsieht.
 */
import { candidates, leafSizes, place, rootPQ, score, type Lay } from './arrange.ts';
import { COLS, REF_G as G, REF_U as U, REF_W as W, heightFor, overlap, type Pos } from './raster.ts';

export interface MItem {
  id: string;
  /** Breite ÷ Höhe */
  ratio: number;
  prio?: boolean;
  /** fast schwarz oder sehr dunkel: wird nicht groß gesetzt, solange hellere Fotos da sind */
  dunkel?: boolean;
}
export interface MTile extends Pos {
  id: string;
}

export const MUSTER = [
  { key: 'magazin', name: 'Magazin' },
  { key: 'versetzt', name: 'Versetzt' },
  { key: 'diagonale', name: 'Diagonale' },
  { key: 'collage', name: 'Collage' },
  { key: 'mosaik', name: 'Mosaik' },
  { key: 'wechsel', name: 'Groß & Reihe' },
] as const;
export type MusterKey = (typeof MUSTER)[number]['key'];

/** Mittlere Farbe eines Fotos (meta.json „#rrggbb“) fast schwarz oder sehr dunkel? */
export function isDark(color?: string) {
  if (!/^#[0-9a-f]{6}$/i.test(color ?? '')) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color!.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.14;
}

/** Aufschlag für Anordnungen, in denen ein dunkles Foto viel Fläche bekommt */
function darkCost(items: MItem[], lay: Lay, ratios: number[]) {
  if (!items.some((i) => i.dunkel)) return 0;
  const leaves = leafSizes(lay, ratios);
  const dark = Math.max(...items.map((it, k) => (it.dunkel ? leaves.get(k)!.area : 0)));
  const bright = Math.max(0, ...items.map((it, k) => (it.dunkel ? 0 : leaves.get(k)!.area)));
  return 8 * dark + (bright && dark >= bright ? 4 : 0);
}

/** Kleiner, fester Zufall (mulberry32) */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const between = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

/** Höchste Höhe eines Blocks bzw. Einzelfotos in Pixeln (bei 1224 px Breite) */
const MAX_H = 900;
/** Kleinste Kantenlänge eines Fotos in Pixeln */
const MIN_PX = 170;

/** Unterkante (erste freie Zeile) im Streifen x … x+b */
const floorOf = (tiles: Pos[], x = 1, b = COLS) =>
  tiles.reduce((m, t) => (t.x < x + b && x < t.x + t.b ? Math.max(m, t.y + t.h) : m), 1);

/** Ein Foto allein, mittig, höchstens MAX_H hoch */
function alone(out: MTile[], it: MItem, y: number, maxB = COLS) {
  if (it.dunkel) maxB = Math.min(maxB, 56);
  const b = Math.min(maxB, Math.round((Math.min(W, MAX_H * it.ratio) + G) / U));
  out.push({ id: it.id, x: Math.floor((COLS - b) / 2) + 1, y, b, h: heightFor(b, it.ratio) });
}

/** Block aus Reihen/Spalten (arrange.ts) auf ganze Schritte; gemeinsame Kanten werden gleich gerundet */
function block(out: MTile[], items: MItem[], lay: Lay, y: number, mirror: boolean) {
  const ratios = items.map((i) => i.ratio);
  // Ließe sich ein dunkles Foto nur als das größte setzen, stehen die Fotos einzeln untereinander (dunkle klein)
  if (items.some((i) => i.dunkel)) {
    const leaves = leafSizes(lay, ratios);
    const max = (dark: boolean) => Math.max(0, ...items.map((i, k) => (Boolean(i.dunkel) === dark ? leaves.get(k)!.area : 0)));
    if (max(true) > max(false) * 1.05) {
      for (const it of items) alone(out, it, floorOf(out));
      return;
    }
  }
  const [P, Q] = rootPQ(lay, ratios);
  // Zu hoch? Schmaler und mittig
  const width = Math.min(W, (MAX_H - Q * G) / P);
  const left = (W - width) / 2;
  const tiles: MTile[] = [];
  for (const [k, box] of place(lay, ratios)) {
    const px = (l: [number, number]) => l[0] * width + l[1] * G;
    const x0 = Math.round((left + px(box.x)) / U);
    const x1 = Math.round((left + px(box.x) + px(box.w) + G) / U);
    const y0 = Math.round(px(box.y) / U);
    const y1 = Math.round((px(box.y) + px(box.h) + G) / U);
    tiles.push({ id: items[k]!.id, x: x0 + 1, y: y + y0, b: x1 - x0, h: y1 - y0 });
  }
  if (mirror) for (const t of tiles) t.x = COLS + 2 - t.x - t.b;
  out.push(...tiles);
}

/** Kleinste Kante eines Fotos in Pixeln, wenn der Block so gebaut wird */
function smallest(lay: Lay, ratios: number[]) {
  const [P, Q] = rootPQ(lay, ratios);
  const width = Math.min(W, (MAX_H - Q * G) / P);
  let min = Infinity;
  for (const [, b] of place(lay, ratios)) min = Math.min(min, b.w[0] * width + b.w[1] * G, b.h[0] * width + b.h[1] * G);
  return min;
}

/** Beste Anordnung der Gruppe nach `cost` (kleiner = besser); zu kleine Fotos zählen stark dagegen */
function bestLay(items: MItem[], cost: (lay: Lay, ratios: number[]) => number): Lay {
  const ratios = items.map((i) => i.ratio);
  let lay: Lay | undefined;
  let bestCost = Infinity;
  for (const c of candidates(items.map((_, k) => k))) {
    const small = smallest(c, ratios);
    const v = cost(c, ratios) + (small < MIN_PX ? 5 + (MIN_PX - small) / 20 : 0);
    if (v < bestCost) {
      bestCost = v;
      lay = c;
    }
  }
  return lay!;
}

const prioSet = (items: MItem[]) => new Set(items.flatMap((i, k) => (i.prio ? [k] : [])));

/** n in Gruppengrößen aus `sizes` teilen; nie bleibt ein einzelnes Foto übrig (außer n = 1) */
function groups<T>(items: T[], sizes: number[], rng: Rng): T[][] {
  const out: T[][] = [];
  let i = 0;
  let last = 0;
  while (i < items.length) {
    const left = items.length - i;
    const max = Math.max(...sizes);
    let n = sizes[Math.floor(rng() * sizes.length)]!;
    if (n === last && sizes.length > 1) n = sizes[(sizes.indexOf(n) + 1) % sizes.length]!;
    if (left <= max) n = left;
    else if (left - n === 1) n = n > 2 ? n - 1 : n + 1;
    out.push(items.slice(i, i + n));
    i += n;
    last = n;
  }
  return out;
}

/** Sehr großes Foto, daneben kleine; Seite wechselt */
function magazin(items: MItem[], rng: Rng) {
  const out: MTile[] = [];
  let mirror = rng() < 0.5;
  for (const g of groups(items, [3, 4, 5], rng)) {
    const y = floorOf(out);
    if (g.length === 1) alone(out, g[0]!, y);
    else {
      const lay = bestLay(g, (l, r) => {
        const leaves = leafSizes(l, r);
        const areas = [...leaves.values()].map((v) => v.area).sort((a, b) => b - a);
        const star = g.findIndex((i) => i.prio);
        // ohne Vorrangfoto zählt das größte helle Foto
        const big = star >= 0 ? leaves.get(star)!.area : Math.max(0, ...g.map((i, k) => (i.dunkel ? 0 : leaves.get(k)!.area)));
        const [P] = rootPQ(l, r);
        return -4 * big + 0.8 * Math.log(1 / P / 1.5) ** 2 + (areas.length > 1 && areas[0]! < 1.8 * areas[1]! ? 1 : 0) + darkCost(g, l, r);
      });
      block(out, g, lay, y, mirror);
      mirror = !mirror;
    }
  }
  return out;
}

/** Dicht gefügt, über die ganze Breite, wechselnde Aufbauten */
function mosaik(items: MItem[], rng: Rng) {
  const out: MTile[] = [];
  for (const g of groups(items, [3, 4, 5], rng)) {
    const y = floorOf(out);
    if (g.length === 1) alone(out, g[0]!, y);
    else {
      const target = 1.4 + rng() * 0.6;
      block(out, g, bestLay(g, (l, r) => score(l, r, target, prioSet(g)) + darkCost(g, l, r)), y, rng() < 0.5);
    }
  }
  return out;
}

/** Abwechselnd ein großes Bild (bzw. zwei Hochformate) und eine Reihe */
function wechsel(items: MItem[], rng: Rng) {
  const out: MTile[] = [];
  let big = true;
  let i = 0;
  while (i < items.length) {
    const y = floorOf(out);
    const left = items.length - i;
    const it = items[i]!;
    let n: number;
    // Kein dunkles Foto auf den großen Platz: dann kommt eine Reihe
    const wide = it.ratio >= 1.2 || it.prio || left === 1 || items[i + 1]!.prio;
    if (big && !(it.dunkel || (!wide && items[i + 1]!.dunkel))) n = wide ? 1 : 2;
    else {
      n = Math.min(left, between(rng, 2, 3));
      if (left - n === 1) n = left <= 4 ? left : n === 3 ? 2 : 3;
      const at = items.slice(i, i + n).findIndex((p) => p.prio);
      if (at >= 0) n = Math.max(1, at);
    }
    const g = items.slice(i, i + n);
    if (n === 1) alone(out, it, y);
    else block(out, g, { t: 'r', ch: g.map((_, k) => ({ t: 'i', k }) as Lay) }, y, false);
    i += n;
    big = !big;
  }
  return out;
}

/** Zwei ungleich breite Spalten, gegeneinander verschoben */
function versetzt(items: MItem[], rng: Rng) {
  const out: MTile[] = [];
  const widths = rng() < 0.5 ? [58, 48] : [48, 58];
  const xs = [1, COLS + 1 - widths[1]!];
  const bottom = [1, 1 + between(rng, 14, 24)];
  for (const it of items) {
    if (it.prio || items.length === 1) {
      const y = floorOf(out) + (out.length ? 6 : 0);
      alone(out, it, y, 92);
      const end = floorOf(out) + 6;
      bottom[0] = bottom[1] = end;
      continue;
    }
    const col = bottom[0]! <= bottom[1]! ? 0 : 1;
    const b = it.dunkel ? 36 : widths[col]!;
    const t = { id: it.id, x: xs[col]!, y: Math.max(bottom[col]!, out.length ? out[out.length - 1]!.y + 4 : 1), b, h: heightFor(b, it.ratio) };
    if (out.some((o) => overlap(o, t))) t.y = floorOf(out, t.x, t.b);
    out.push(t);
    bottom[col] = t.y + t.h + between(rng, 4, 8);
  }
  return out;
}

/** Treppe: die Fotos steigen schräg ab und wieder auf */
function diagonale(items: MItem[], rng: Rng) {
  const out: MTile[] = [];
  const zig = [0, 0.5, 1, 0.5];
  const start = between(rng, 0, 3);
  items.forEach((it, n) => {
    const wish = Math.min(96, (it.ratio < 1 ? between(rng, 38, 44) : between(rng, 52, 60)) + (it.prio ? 22 : 0));
    const b = it.dunkel ? Math.min(wish, 40) : wish;
    const x = 1 + Math.round((COLS - b) * zig[(n + start) % zig.length]!);
    const prev = out[out.length - 1];
    const y = Math.max(floorOf(out, x, b), prev ? prev.y + Math.round(prev.h * 0.55) : 1);
    out.push({ id: it.id, x, y, b, h: heightFor(b, it.ratio) });
  });
  return out;
}

/** Freie Collage mit bewusstem Weißraum */
function collage(items: MItem[], rng: Rng) {
  const out: MTile[] = [];
  const widths = [62, 36, 46, 34, 54, 40];
  const at = [0, 1, 0.3, 0.85, 0.1, 0.65];
  const start = between(rng, 0, 5);
  items.forEach((it, n) => {
    const k = (n + start) % widths.length;
    let b = widths[k]! + between(rng, -2, 4) + (it.ratio > 1.2 ? 10 : 0);
    if (it.ratio < 0.9) b = Math.min(b, 48);
    b = Math.max(34, Math.min(it.prio ? 84 : 72, b + (it.prio ? 24 : 0)));
    if (it.dunkel) b = Math.min(b, 36);
    const x = 1 + Math.round((COLS - b) * at[k]!);
    const prev = out[out.length - 1];
    const floor = floorOf(out, x, b);
    const y = Math.max(floor + (floor > 1 ? between(rng, 3, 9) : 0), prev ? prev.y + between(rng, 6, 14) : 1);
    out.push({ id: it.id, x, y, b, h: heightFor(b, it.ratio) });
  });
  return out;
}

const RUN: Record<MusterKey, (items: MItem[], rng: Rng) => MTile[]> = { magazin, versetzt, diagonale, collage, mosaik, wechsel };

/** Die Fotos nach dem Muster anordnen; `cap` = zusätzliche Höhe je Kachel (Beschriftung bei Archiv und Film) */
export function muster(key: MusterKey, items: MItem[], seed = 1, cap = 0): MTile[] {
  if (!items.length) return [];
  const rng = random(seed * 7919 + items.length);
  // „dunkel“ zählt nur, solange es hellere Fotos gibt; ein Vorrangfoto bleibt groß
  const bright = items.some((i) => !i.dunkel);
  items = items.map((i) => (i.dunkel && (!bright || i.prio) ? { ...i, dunkel: false } : i));
  // Ein einzelnes Foto: je Muster ein eigener Platz
  const out = items.length === 1 && key !== 'diagonale' && key !== 'collage' ? [] : RUN[key](items, rng);
  if (!out.length) alone(out, items[0]!, 1);
  return cap ? pushDown(out, cap) : out;
}

/** Jede Kachel um `cap` höher; was darunter lag, rückt entsprechend nach unten */
function pushDown(tiles: MTile[], cap: number): MTile[] {
  const done: { old: MTile; now: MTile }[] = [];
  for (const t of [...tiles].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let shift = 0;
    for (const p of done) {
      if (p.old.x < t.x + t.b && t.x < p.old.x + p.old.b && p.old.y + p.old.h <= t.y) {
        shift = Math.max(shift, p.now.y + p.now.h - (p.old.y + p.old.h));
      }
    }
    done.push({ old: t, now: { ...t, y: t.y + shift, h: t.h + cap } });
  }
  return done.map((d) => d.now);
}

/** Erzeugte Kacheln um feste (gesperrte) herum setzen: was sie träfe, rückt nach unten */
export function avoid<T extends Pos>(tiles: T[], fixed: Pos[]): T[] {
  const placed: Pos[] = [...fixed];
  let shift = 0;
  return [...tiles]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((t) => {
      const n = { ...t, y: t.y + shift };
      for (let hit = placed.find((p) => overlap(p, n)); hit; hit = placed.find((p) => overlap(p, n))) n.y = hit.y + hit.h;
      shift = Math.max(shift, n.y - t.y);
      placed.push(n);
      return n;
    });
}

/** Zahl aus einem Namen (z. B. Ordner des Albums) als Startwert */
export const seedOf = (name: string) => [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 9973;

/** Passendes Muster zu Anzahl und Formaten, nie dasselbe wie beim Nachbarn davor */
export function pickMuster(items: MItem[], seed: number, previous?: MusterKey): MusterKey {
  const n = items.length;
  const portraits = items.filter((i) => i.ratio < 1).length / Math.max(1, n);
  const list: MusterKey[] =
    n <= 2 ? ['wechsel', 'versetzt', 'diagonale']
    : n <= 5 ? (portraits > 0.7 ? ['wechsel', 'versetzt', 'mosaik'] : ['magazin', 'mosaik', 'versetzt', 'wechsel'])
    : ['magazin', 'mosaik', 'wechsel', 'versetzt', 'collage'];
  const at = seed % list.length;
  return list[at] === previous ? list[(at + 1) % list.length]! : list[at]!;
}
