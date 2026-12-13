/**
 * Anordnung der Fotos einer Mappe im Portfolio (seit 12.12.2026, Jeskos Wunsch: „immer mindestens 3 große Fotos,
 * spannend angeordnet, kein Platz rechts, zwei kleine nebeneinander lieber untereinander“).
 *
 * Eine Anordnung ist ein kleiner Baum aus Reihen (r: gleich hoch, nebeneinander) und Spalten (c: gleich breit,
 * untereinander), die Blätter sind Fotos (i). Weil jede Reihe/Spalte ihr eigenes Seitenverhältnis hat, lässt sich
 * ausrechnen, wie breit/hoch alles wird – ganz ohne Anschnitt (bis auf die Lücken, die object-fit: cover schluckt).
 * Die Reihenfolge der Fotos bleibt immer erhalten.
 *
 * Für jede Gruppe von Fotos werden alle Anordnungen bis Tiefe 2 durchprobiert (Reihe aus Fotos und Spalten mit 2–3
 * Fotos, oder Spalte aus Reihen mit 1–3 Fotos) und die beste genommen:
 *  - Gesamt-Seitenverhältnis nahe am Ziel (Breite füllen, aber nicht höher als der Bildschirm),
 *  - kein Foto deutlich kleiner als sein fairer Anteil an der Fläche (sonst „zwei kleine nebeneinander“),
 *  - kleiner Bonus für gemischte Anordnungen (ein großes Foto, daneben zwei übereinander), damit es lebendig wird.
 */

export type Lay = { t: 'i'; k: number } | { t: 'r' | 'c'; ch: Lay[] };

/** Seitenverhältnis (Breite/Höhe) eines Knotens, Lücken nicht mitgerechnet */
export function asp(n: Lay, r: number[]): number {
  if (n.t === 'i') return r[n.k] ?? 1;
  const parts = n.ch.map((c) => asp(c, r));
  if (n.t === 'r') return parts.reduce((a, b) => a + b, 0);
  return 1 / parts.reduce((a, b) => a + 1 / b, 0);
}

/** Wachstumsanteil eines Kindes in seinem Eltern-Knoten (Reihe: Breite ∝ Seitenverhältnis, Spalte: Höhe ∝ 1/Verhältnis) */
export const grow = (child: Lay, parent: 'r' | 'c', r: number[]) =>
  parent === 'r' ? asp(child, r) : 1 / asp(child, r);

/** Breite (Anteil an der Gesamtbreite) und Fläche (Anteil an der Gesamtfläche) jedes Fotos */
export function leafSizes(root: Lay, r: number[]) {
  const total = 1 / asp(root, r);
  const out = new Map<number, { w: number; area: number }>();
  const walk = (n: Lay, w: number) => {
    const h = w / asp(n, r);
    if (n.t === 'i') out.set(n.k, { w, area: (w * h) / total });
    else if (n.t === 'r') n.ch.forEach((c) => walk(c, h * asp(c, r)));
    else n.ch.forEach((c) => walk(c, w));
  };
  walk(root, 1);
  return out;
}

const img = (k: number): Lay => ({ t: 'i', k });

/** Alle Zerlegungen einer Liste in aufeinanderfolgende Stücke von 1 bis max Elementen */
function* parts<T>(a: T[], max: number): Generator<T[][]> {
  if (!a.length) {
    yield [];
    return;
  }
  for (let l = 1; l <= Math.min(max, a.length); l++) {
    for (const rest of parts(a.slice(l), max)) yield [a.slice(0, l), ...rest];
  }
}

/** Möglichkeiten für ein Stück ks innerhalb eines Knotens vom Typ outer (das Stück steht quer dazu) */
function inner(ks: number[], outer: 'r' | 'c'): Lay[] {
  if (ks.length === 1) return [img(ks[0]!)];
  const t = outer === 'r' ? 'c' : 'r';
  const out: Lay[] = [{ t, ch: ks.map(img) }];
  // eine Ebene tiefer: z. B. in einer Spalte oben zwei Fotos nebeneinander, darunter eins
  for (const p of parts(ks, 2)) {
    if (p.length < 2 || p.length === ks.length) continue;
    out.push({ t, ch: p.map((s) => (s.length === 1 ? img(s[0]!) : { t: outer, ch: s.map(img) })) });
  }
  return out;
}

/** Alle Kombinationen aus je einer Möglichkeit pro Stück */
function combos(lists: Lay[][]): Lay[][] {
  return lists.reduce<Lay[][]>((acc, l) => acc.flatMap((a) => l.map((x) => [...a, x])), [[]]);
}

/** Alle Kandidaten-Anordnungen für die Fotos ks (in dieser Reihenfolge) */
export function candidates(ks: number[]): Lay[] {
  if (ks.length === 1) return [img(ks[0]!)];
  const out: Lay[] = [];
  for (const p of parts(ks, 4)) {
    if (p.length < 2) continue;
    for (const outer of ['r', 'c'] as const) {
      for (const ch of combos(p.map((s) => inner(s, outer)))) out.push({ t: outer, ch });
    }
  }
  return out;
}

const mixed = (n: Lay): boolean =>
  n.t !== 'i' && n.ch.some((c) => c.t !== 'i' && c.t !== n.t);
const hasCol3 = (n: Lay): boolean =>
  n.t !== 'i' && ((n.t === 'c' && n.ch.length >= 3) || n.ch.some(hasCol3));

/**
 * Bewertung (kleiner ist besser) einer Anordnung bei gewünschtem Seitenverhältnis target.
 * prio (seit 13.12.2026, CMS „Große Fotos“): Indizes der Fotos mit Vorrang – hat eins eine kleinere Fläche als das
 * größte Foto ohne Vorrang, gibt es eine kräftige Strafe, damit sie praktisch immer zu den größten gehören.
 */
export function score(n: Lay, r: number[], target: number, prio?: Set<number>) {
  const A = asp(n, r);
  const leaves = leafSizes(n, r);
  const sizes = [...leaves.values()];
  const fair = 1 / sizes.length;
  let s = 3 * Math.log(A / target) ** 2;
  // Höher als gewünscht ist schlimmer als flacher: dann würde es schmaler als die Seite (Platz rechts)
  if (A < target * 0.85) s += 20 * Math.log((target * 0.85) / A) ** 2;
  // Fotos, die deutlich kleiner als ihr fairer Anteil sind
  for (const { area } of sizes) if (area < 0.5 * fair) s += ((0.5 * fair - area) / fair) * 5;
  if (hasCol3(n)) s += 0.3;
  // Ab 4 Fotos keine gleich großen Kacheln (Jesko, 12.12.2026): lieber ein großes und kleinere dazu
  if (sizes.length >= 4) {
    const areas = sizes.map((x) => x.area);
    if (Math.max(...areas) / Math.min(...areas) < 1.35) s += 1.5;
  }
  if (mixed(n)) s -= 0.12;
  if (prio?.size) {
    let maxOther = 0;
    for (const [k, { area }] of leaves) if (!prio.has(k)) maxOther = Math.max(maxOther, area);
    for (const [k, { area }] of leaves) if (prio.has(k) && area < maxOther) s += 4 * (maxOther / area - 1);
  }
  return s;
}

/** Beste Anordnung für die Fotos ks (prio: Fotos mit Vorrang, siehe score) */
export function best(ks: number[], r: number[], target: number, prio?: Set<number>) {
  let lay = candidates(ks)[0]!;
  let sc = Infinity;
  for (const c of candidates(ks)) {
    const v = score(c, r, target, prio);
    if (v < sc) {
      sc = v;
      lay = c;
    }
  }
  return { lay, score: sc, a: asp(lay, r) };
}

export type Page = { ks: number[]; lay: Lay; a: number };

/**
 * Karussell (Laptop): Fotos in Seiten zu 3 (oder 4) aufteilen, jede Seite spannend angeordnet. Alle Seiten werden
 * gleich hoch gezeigt; deshalb sollen ihre Seitenverhältnisse möglichst gleich sein (sonst wäre eine Seite schmaler).
 * Probiert mehrere Ziel-Verhältnisse und nimmt die Aufteilung mit der kleinsten Summe.
 */
export function paginate(r: number[]): Page[] {
  const n = r.length;
  let bestPages: Page[] = [];
  let bestCost = Infinity;
  for (let target = 1.9; target <= 2.41; target += 0.1) {
    const cost: number[] = Array(n + 1).fill(Infinity);
    const pick: Page[][] = Array(n + 1).fill(null).map(() => []);
    cost[n] = 0;
    for (let i = n - 1; i >= 0; i--) {
      for (const size of [3, 4, 5]) {
        if (i + size > n || cost[i + size] === Infinity) continue;
        const ks = Array.from({ length: size }, (_, j) => i + j);
        const b = best(ks, r, target);
        const c = b.score + 8 * Math.log(b.a / target) ** 2 + (size === 4 ? 0.4 : size === 5 ? 1.2 : 0) + cost[i + size]!;
        if (c < cost[i]!) {
          cost[i] = c;
          pick[i] = [{ ks, lay: b.lay, a: b.a }, ...pick[i + size]!];
        }
      }
    }
    if (cost[0]! < bestCost) {
      bestCost = cost[0]!;
      bestPages = pick[0]!;
    }
  }
  return bestPages;
}

/**
 * Karussell (Handy): Seiten zum Hochhalten. Ein Hochformat steht allein; Querformate kommen zu zweit untereinander
 * (statt klein nebeneinander). So sind die Seiten etwa gleich hoch.
 */
export function paginatePhone(r: number[], only?: number[]): Page[] {
  const groups: number[][] = [];
  let cur: number[] = [];
  let inv = 0; // Summe der Kehrwerte = Höhe bei Breite 1
  (only ?? r.map((_, k) => k)).forEach((k) => {
    const ratio = r[k]!;
    const h = 1 / ratio;
    if (cur.length && (inv >= 1.2 || inv + h > 2.05)) {
      groups.push(cur);
      cur = [];
      inv = 0;
    }
    cur.push(k);
    inv += h;
  });
  if (cur.length) {
    // Ein einzelnes Querformat am Ende lieber zur vorigen Seite, wenn die nicht zu hoch wird
    const last = groups[groups.length - 1];
    const lastInv = last ? last.reduce((a, k) => a + 1 / r[k]!, 0) : 0;
    if (last && inv < 1 && lastInv + inv <= 2.3) last.push(...cur);
    else groups.push(cur);
  }
  return groups.map((ks) => {
    const lay: Lay = ks.length === 1 ? img(ks[0]!) : { t: 'c', ch: ks.map(img) };
    return { ks, lay, a: asp(lay, r) };
  });
}

/**
 * Große Mappen (ab 6 Fotos, seit 12.12.2026): oben 3 (selten 4) große Fotos spannend angeordnet, darunter ein
 * Streifen zum Blättern mit den übrigen Fotos. Jede Streifen-Seite ist eine Reihe aus 2–4 Fotos, gleich hoch, über die
 * ganze Breite (wie eine Pressebilder-Seite).
 */
export function splitBig(r: number[], target: number, prio?: Set<number>) {
  const n = r.length;
  let choice: { head: Page; rest: number[]; cost: number } | null = null;
  // Mit Vorrang-Fotos (die stehen ganz vorne, siehe portfolio.astro): oben mindestens so viele Fotos, wie bis zum
  // letzten Vorrang-Foto nötig sind, höchstens 5 – der Rest der großen Fotos kommt in den Streifen
  const need = prio?.size ? Math.max(...prio) + 1 : 0;
  const feasible = [3, 4, 5].filter((k) => n - k >= 2);
  const wanted = feasible.filter((k) => k >= need);
  for (const k of wanted.length ? wanted : [feasible[feasible.length - 1]!]) {
    const ks = Array.from({ length: k }, (_, j) => j);
    const rest = Array.from({ length: n - k }, (_, j) => k + j);
    const h = best(ks, r, target, prio);
    const cost = 2 * h.score + (k === 4 ? 0.3 : k === 5 ? 0.8 : 0) + stripPlan(rest, r).cost;
    if (!choice || cost < choice.cost) choice = { head: { ks, lay: h.lay, a: h.a }, rest, cost };
  }
  return choice!;
}

/** Seiten des Streifens: Reihen aus 2–4 Fotos, möglichst ähnlich flach (Ziel etwa 3:1), am liebsten 3 je Seite */
export const stripPages = (ks: number[], r: number[]) => stripPlan(ks, r).pages;

function stripPlan(ks: number[], r: number[], target = 3): { pages: Page[]; cost: number } {
  const n = ks.length;
  const cost: number[] = Array(n + 1).fill(Infinity);
  const pick: Page[][] = Array(n + 1).fill(null).map(() => []);
  cost[n] = 0;
  for (let i = n - 1; i >= 0; i--) {
    for (const size of [1, 2, 3, 4, 5]) {
      if (i + size > n || cost[i + size] === Infinity) continue;
      const part = ks.slice(i, i + size);
      const lay: Lay = { t: 'r', ch: part.map(img) };
      const a = asp(lay, r);
      const c = 3 * Math.log(a / target) ** 2 + [0, 3, 1, 0, 0.3, 0.6][size]! + cost[i + size]!;
      if (c < cost[i]!) {
        cost[i] = c;
        pick[i] = [{ ks: part, lay, a }, ...pick[i + size]!];
      }
    }
  }
  return { pages: pick[0]!, cost: cost[0]! };
}

/**
 * Genaue Maße (seit 12.12.2026): Jede Breite und Höhe ist linear in der Gesamtbreite W und der Lücke g, also
 * a·W + b·g. So bekommt jedes Foto genau sein Seitenverhältnis – ohne Anschnitt und ohne dass der Browser Höhen aus
 * „stretch“ ableiten muss (Safari hat dabei Fotos flach gedrückt und unten Leere gelassen).
 * Für jeden Knoten gilt Höhe = P·Breite + Q·g.
 */
export type Lin = [number, number];
function pq(n: Lay, r: number[]): [number, number] {
  if (n.t === 'i') return [1 / (r[n.k] ?? 1), 0];
  const ch = n.ch.map((c) => pq(c, r));
  if (n.t === 'c') return [ch.reduce((a, [p]) => a + p, 0), ch.reduce((a, [, q]) => a + q, 0) + (ch.length - 1)];
  const P = 1 / ch.reduce((a, [p]) => a + 1 / p, 0);
  const Q = (ch.reduce((a, [p, q]) => a + q / p, 0) - (ch.length - 1)) * P;
  return [P, Q];
}
export const rootPQ = pq;

/** Lage jedes Fotos (links, oben, Breite, Höhe), jeweils [a, b] = a·W + b·g; W = Breite der Wurzel, g = Lücke */
export type Box = { x: Lin; y: Lin; w: Lin; h: Lin };
export function place(root: Lay, r: number[]) {
  const out = new Map<number, Box>();
  const add = (u: Lin, v: Lin): Lin => [u[0] + v[0], u[1] + v[1]];
  const walk = (n: Lay, x: Lin, y: Lin, w: Lin) => {
    const [P, Q] = pq(n, r);
    const h: Lin = [P * w[0], P * w[1] + Q];
    if (n.t === 'i') return void out.set(n.k, { x, y, w, h });
    let off: Lin = n.t === 'c' ? y : x;
    for (const c of n.ch) {
      const [Pc, Qc] = pq(c, r);
      // Spalte: Kinder so breit wie die Spalte; Reihe: Kinder so hoch wie die Reihe
      const cw: Lin = n.t === 'c' ? w : [h[0] / Pc, (h[1] - Qc) / Pc];
      const ch: Lin = [Pc * cw[0], Pc * cw[1] + Qc];
      if (n.t === 'c') walk(c, x, off, cw);
      else walk(c, off, y, cw);
      off = add(add(off, n.t === 'c' ? ch : cw), [0, 1]);
    }
  };
  walk(root, [0, 0], [0, 0], [1, 0]);
  return out;
}

/** Handy: Blöcke abwechselnd ein großes Foto und zwei kleine nebeneinander darunter (1, 2, 1, 2 …).
 *  Ein Foto mit Vorrang (prio, seit 13.12.2026) steht immer allein; Paare bestehen nur aus Fotos ohne Vorrang. */
export function phoneBlocks(ks: number[], r: number[], prio?: Set<number>): Page[] {
  const out: Page[] = [];
  let i = 0;
  let single = true;
  const big = (j: number) => Boolean(prio?.has(ks[j]!));
  while (i < ks.length) {
    const left = ks.length - i;
    let take: number;
    if (big(i)) {
      take = 1;
      single = true; // gleich folgt der Wechsel: danach zwei kleine
    } else {
      take = single ? (left === 2 && out.length ? 2 : 1) : Math.min(2, left);
      if (take === 2 && big(i + 1)) take = 1;
    }
    const part = ks.slice(i, i + take);
    const lay: Lay = part.length === 1 ? img(part[0]!) : { t: 'r', ch: part.map(img) };
    out.push({ ks: part, lay, a: asp(lay, r) });
    i += take;
    single = !single;
  }
  return out;
}
