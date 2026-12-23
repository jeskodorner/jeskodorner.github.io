/**
 * Das Raster der Layouts (seit 23.12.2026) – gemeinsam für Website (layout.ts), Editor (scripts/gestalten/) und Automatik
 * (muster.ts). Reine Rechnung ohne Astro, damit `node --test` sie direkt prüfen kann.
 *
 * 120 Schritte über die Breite (vorher 12 Spalten). Ein Schritt u = (Breite + g) / 120, g = Bildabstand; eine Kachel ist
 * b·u − g breit und h·u − g hoch. Ein altes 12er-Layout sieht damit nach der Umrechnung mit Faktor 10 exakt gleich aus:
 * 10·b·(W+g)/120 − g = b·(W+g)/12 − g.
 */

/** Schritte über die Breite – die einzige Stelle, an der diese Zahl steht */
export const COLS = 120;
/** Spalten der alten Dateien (ohne Angabe "spalten") */
export const OLD_COLS = 12;
/** Ein altes Kästchen in neuen Schritten */
export const STEP = COLS / OLD_COLS;
/** Abstand im Verhältnis zum alten Kästchen (nur Editor-Darstellung) */
export const GAP_RATIO = 0.18;
/** Kleinste Breite/Höhe einer Kachel in Schritten */
export const MIN_SIZE = 6;
/** Bezugsmaße am Computer für Seitenverhältnisse: Inhaltsbreite und Bildabstand bei ca. 1440 px */
export const REF_W = 1224;
export const REF_G = 16;
export const REF_U = (REF_W + REF_G) / COLS;

export interface Pos {
  x: number;
  y: number;
  b: number;
  h: number;
}

/** Faktor, mit dem die Zahlen einer Datei umgerechnet werden (Angabe "spalten", ohne Angabe 12) */
export function factorOf(data: unknown): number {
  const s = (data as { spalten?: unknown } | null)?.spalten;
  return COLS / (typeof s === 'number' && s > 0 && Number.isFinite(s) ? s : OLD_COLS);
}

/** Aus den Zahlen einer Datei ins 120er-Raster: x' = (x−1)·f + 1, b' = b·f, ebenso y und h */
export const scalePos = (p: Pos, f: number): Pos => ({ x: (p.x - 1) * f + 1, y: (p.y - 1) * f + 1, b: p.b * f, h: p.h * f });

export const overlap = (a: Pos, b: Pos) => a.x < b.x + b.b && b.x < a.x + a.b && a.y < b.y + b.h && b.y < a.y + a.h;

/** Sichtbares Seitenverhältnis (Breite ÷ Höhe) einer Kachel am Computer */
export const pixelRatio = (p: { b: number; h: number }) => (p.b * REF_U - REF_G) / (p.h * REF_U - REF_G);

/** Höhe in Schritten, mit der eine Kachel der Breite b das Seitenverhältnis `ratio` hat */
export const heightFor = (b: number, ratio: number) => Math.max(1, Math.round(((b * REF_U - REF_G) / ratio + REF_G) / REF_U));
/** Umgekehrt: Breite zur Höhe */
export const widthFor = (h: number, ratio: number) => Math.max(1, Math.round(((h * REF_U - REF_G) * ratio + REF_G) / REF_U));

// ---------- Handy ----------

/** Eintrag der eigenen Handy-Sortierung: Verweis auf eine Kachel (Foto, Video oder Kreisel – erkannt am ersten Foto) */
export interface PhoneEntry {
  bild?: string;
  video?: string;
  kreisel?: string;
  breite: 'ganz' | 'halb';
  aus?: boolean;
}

/** Was die Handy-Regel von einer Kachel wissen muss (Kacheln in Lesereihenfolge des Computers) */
export interface PhoneItem extends Pos {
  kind: 'bild' | 'video' | 'kreisel';
  /** Dateiname(n) der Kachel (Kreisel: alle Fotos) */
  files: string[];
  /** Vorrangfoto („Große Fotos“) */
  prio?: boolean;
}

export interface PhonePlace {
  /** 2 = volle Breite, 1 = halbe Breite */
  span: 1 | 2;
  /** Platz in der Handy-Reihenfolge (0, 1, …) */
  order: number;
  /** Seitenverhältnis am Handy (Breite ÷ Höhe) */
  ar: number;
  hidden: boolean;
}

const arOf = (i: PhoneItem) => i.b / i.h;
/** Kacheln, die am Handy immer die volle Breite bekommen: Kreisel, Video, Vorrang, mehr als halb breit, Querformat */
export const isBig = (i: PhoneItem) => i.kind !== 'bild' || Boolean(i.prio) || i.b > COLS / 2 || arOf(i) > 1.15;

const sideBySide = (a: PhoneItem, b: PhoneItem) =>
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) >= 0.5 * Math.min(a.h, b.h) && (a.x + a.b <= b.x || b.x + b.b <= a.x);
/** Passen zwei Kacheln nebeneinander? Beide schmal und entweder am Computer nebeneinander oder fast gleiches Format */
const pairs = (a: PhoneItem, b: PhoneItem) => {
  if (isBig(a) || isBig(b)) return false;
  const d = Math.max(arOf(a), arOf(b)) / Math.min(arOf(a), arOf(b));
  return d <= 1.15 || (d <= 1.25 && sideBySide(a, b));
};

/** Ohne eigene Sortierung: Lesereihenfolge; nur passende Nachbarn teilen sich eine Zeile (gleich hoch), sonst volle Breite */
export function autoPhone(items: PhoneItem[]): PhonePlace[] {
  const out: PhonePlace[] = items.map((i, n) => ({ span: 2, order: n, ar: arOf(i), hidden: false }));
  for (let n = 0; n + 1 < items.length; n++) {
    if (!pairs(items[n]!, items[n + 1]!)) continue;
    const ar = Math.sqrt(arOf(items[n]!) * arOf(items[n + 1]!));
    out[n] = { ...out[n]!, span: 1, ar };
    out[n + 1] = { ...out[n + 1]!, span: 1, ar };
    n++;
  }
  return out;
}

export const matches = (e: PhoneEntry, i: PhoneItem) =>
  i.kind === 'kreisel' ? e.kreisel !== undefined && i.files.includes(e.kreisel) : (i.kind === 'video' ? e.video : e.bild) === i.files[0];

export const entryFor = (i: PhoneItem, breite: PhoneEntry['breite'], aus = false): PhoneEntry => ({
  ...(i.kind === 'kreisel' ? { kreisel: i.files[0] } : i.kind === 'video' ? { video: i.files[0] } : { bild: i.files[0] }),
  breite,
  ...(aus ? { aus: true } : {}),
});

/**
 * Reihenfolge und Breiten am Handy als Liste von { Index der Kachel, Breite, aus }: die eigene Sortierung (Einträge zu
 * fehlenden Kacheln fallen weg), neue Kacheln hinten angehängt; ohne Sortierung die automatische Regel.
 */
export function phoneOrder(items: PhoneItem[], list: PhoneEntry[] | null | undefined): { i: number; breite: PhoneEntry['breite']; aus: boolean }[] {
  const auto = autoPhone(items);
  const own = (i: number) => ({ i, breite: auto[i]!.span === 2 ? ('ganz' as const) : ('halb' as const), aus: false });
  if (!list) return items.map((_, i) => own(i));
  const used = new Set<number>();
  const out: { i: number; breite: PhoneEntry['breite']; aus: boolean }[] = [];
  for (const e of list) {
    const i = items.findIndex((t, n) => !used.has(n) && matches(e, t));
    if (i < 0) continue;
    used.add(i);
    out.push({ i, breite: e.breite === 'halb' ? 'halb' : 'ganz', aus: Boolean(e.aus) });
  }
  items.forEach((_, i) => !used.has(i) && out.push({ ...own(i), breite: isBig(items[i]!) ? 'ganz' : 'halb' }));
  return out;
}

/** Endgültige Handy-Plätze je Kachel (gleiche Reihenfolge wie `items`) */
export function phonePlaces(items: PhoneItem[], list: PhoneEntry[] | null | undefined): PhonePlace[] {
  if (!list) return autoPhone(items);
  const order = phoneOrder(items, list);
  const out: PhonePlace[] = items.map((t) => ({ span: 2, order: 0, ar: arOf(t), hidden: false }));
  order.forEach((o, n) => (out[o.i] = { ...out[o.i]!, order: n, hidden: o.aus }));
  // Zwei „halb“ hintereinander teilen sich eine Zeile (gleich hoch); ein einzelnes „halb“ bekommt die volle Breite
  const shown = order.filter((o) => !o.aus);
  for (let n = 0; n + 1 < shown.length; n++) {
    const [a, b] = [shown[n]!, shown[n + 1]!];
    if (a.breite !== 'halb' || b.breite !== 'halb' || items[a.i]!.kind === 'kreisel' || items[b.i]!.kind === 'kreisel') continue;
    const ar = Math.sqrt(arOf(items[a.i]!) * arOf(items[b.i]!));
    for (const o of [a, b]) out[o.i] = { ...out[o.i]!, span: 1, ar };
    n++;
  }
  return out;
}

/** Handy-Liste aus einer Datei bereinigen (nie Fehler werfen); null = keine eigene Sortierung */
export function parsePhone(raw: unknown): PhoneEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PhoneEntry[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const key = (['bild', 'video', 'kreisel'] as const).find((k) => typeof r[k] === 'string');
    if (!key) continue;
    out.push({ [key]: r[key] as string, breite: r.breite === 'halb' ? 'halb' : 'ganz', ...(r.aus === true ? { aus: true } : {}) } as PhoneEntry);
  }
  return out.length ? out : null;
}
