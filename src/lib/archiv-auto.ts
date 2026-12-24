/**
 * Automatik des Archivs (seit 24.12.2026, Jeskos Wunsch): Alle Alben liegen nach Datum in randvollen Reihen. Karten, die
 * Jesko im Editor selbst größer gezogen oder verschoben hat („eigen“), behalten Platz und Größe; alle übrigen Karten
 * füllen den Rest lückenlos. Neue Alben ordnen sich von selbst ein.
 *
 * Reine Rechnung ohne Astro: Website (layout.ts), Editor (scripts/gestalten/) und `node --test` nutzen dieselbe Datei.
 * Einheit sind die Schritte aus raster.ts (120 = volle Breite).
 */
import { COLS, REF_G, REF_U, overlap, type Pos } from './raster.ts';

export interface Karte {
  id: string;
  /** Seitenverhältnis des Titelbilds (Breite ÷ Höhe) */
  ratio: number;
  /** „Groß im Archiv zeigen“ (CMS): höhere Reihe */
  gross?: boolean;
}
export type Platz = Pos & { id: string };

/** Beschriftung unter dem Bild (Titel, Datum, Abstände) am Computer in Pixeln */
const CAP = 52;
/** Wunschhöhe eines Bildes in einer Reihe und größte Höhe eines Bildes allein in seiner Reihe (Pixel bei 1440 px) */
const ZIEL = 400;
const ZIEL_GROSS = 560;
const MAX_BILD = 640;
/** Schmalste Karte und kleinste Höhe, die die Automatik vergibt (Schritte) */
export const MIN_B = 26;
export const MIN_H = 24;
const REIHE = 4;

const bildB = (b: number) => b * REF_U - REF_G;
const bildH = (h: number) => h * REF_U - REF_G - CAP;
const schritte = (px: number) => Math.round((px + CAP + REF_G) / REF_U);
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);

/** `total` Schritte im Verhältnis der Formate verteilen, jede Karte mindestens MIN_B (wenn es reicht) */
function breiten(ratios: number[], total: number): number[] {
  const min = Math.min(MIN_B, Math.floor(total / ratios.length));
  const out = ratios.map(() => 0);
  const offen = new Set(ratios.keys());
  let rest = total;
  // zu schmale Karten auf die Mindestbreite setzen, den Rest neu verteilen
  for (let again = true; again; ) {
    again = false;
    const s = sum([...offen].map((i) => ratios[i]!));
    for (const i of offen) {
      out[i] = (ratios[i]! / s) * rest;
      if (out[i]! < min) {
        out[i] = min;
        rest -= min;
        offen.delete(i);
        again = true;
        break;
      }
    }
  }
  // auf ganze Schritte runden, Summe bleibt genau `total`
  let genau = 0;
  let vergeben = 0;
  return out.map((b) => {
    genau += b;
    const n = Math.round(genau) - vergeben;
    vergeben += n;
    return n;
  });
}

/** Bildhöhe (Pixel), bei der die Karten eine Reihe der Breite `b` ohne Anschnitt füllen */
const natur = (ratios: number[], b: number) => (b * REF_U - ratios.length * REF_G) / sum(ratios);

function reihe(karten: Karte[], x: number, y: number, b: number, h: number): Platz[] {
  let at = x;
  return breiten(karten.map((k) => k.ratio), b).map((w, i) => {
    const p = { id: karten[i]!.id, x: at, y, b: w, h };
    at += w;
    return p;
  });
}

interface Plan {
  /** Kosten der besten Verteilung der ersten i Karten, schlechteste Reihe darin, Höhe und Beginn der letzten Reihe */
  kosten: number;
  schlimm: number;
  hoehe: number;
  von: number;
}
/** Volle Reihen: die beste Verteilung für jeden Anfang der Schlange auf einmal */
function reihenPlan(karten: Karte[]): Plan[] {
  const plan: Plan[] = [{ kosten: 0, schlimm: 0, hoehe: 0, von: 0 }];
  for (let i = 1; i <= karten.length; i++) {
    let best: Plan | undefined;
    for (let j = i - 1; j >= Math.max(0, i - REIHE); j--) {
      const r = karten.slice(j, i).map((k) => k.ratio);
      const voll = natur(r, COLS);
      const eng = Math.max(0, Math.log((MIN_B * REF_U - REF_G) / (Math.min(voll, MAX_BILD) * Math.min(...r))));
      const ziel = karten.slice(j, i).some((k) => k.gross) ? ZIEL_GROSS : ZIEL;
      const c = Math.log(voll / ziel) ** 2 + 4 * eng ** 2 + (voll > MAX_BILD ? 0.4 + Math.log(voll / MAX_BILD) : 0);
      const kosten = plan[j]!.kosten + c;
      if (!best || kosten < best.kosten) {
        best = { kosten, schlimm: Math.max(plan[j]!.schlimm, c), hoehe: plan[j]!.hoehe + schritte(Math.min(voll, MAX_BILD)), von: j };
      }
    }
    plan.push(best!);
  }
  return plan;
}
/** Die ersten `n` Karten als volle Reihen ab Zeile `y` */
function volleReihen(karten: Karte[], plan: Plan[], n: number, y: number): Platz[] {
  const out: Platz[] = [];
  for (let e = n; e > 0; e = plan[e]!.von) {
    const a = plan[e]!.von;
    out.unshift(...reihe(karten.slice(a, e), 1, y + plan[a]!.hoehe, COLS, plan[e]!.hoehe - plan[a]!.hoehe));
  }
  return out;
}

/** Alle Aufteilungen von n Karten in Reihen zu 1–3 */
function* teilungen(n: number): Generator<number[]> {
  if (!n) return yield [];
  for (let a = 1; a <= Math.min(3, n); a++) for (const rest of teilungen(n - a)) yield [a, ...rest];
}
/** Freie Fläche neben einer eigenen Karte mit den nächsten Karten füllen (gestapelte Reihen, möglichst wenig Anschnitt) */
function fuellen(karten: Karte[], f: Pos, hoechstens: number): Platz[] {
  let best: { kosten: number; plaetze: Platz[] } | undefined;
  for (let n = 1; n <= Math.min(8, hoechstens); n++) {
    for (const teil of teilungen(n)) {
      if (teil.length * MIN_H > f.h || Math.max(...teil) * MIN_B > f.b) continue;
      let i = 0;
      const zeilen = teil.map((a) => karten.slice(i, (i += a)));
      const nat = zeilen.map((z) => natur(z.map((k) => k.ratio), f.b));
      const platz = f.h * REF_U - teil.length * (REF_G + CAP);
      const s = platz / sum(nat);
      let genau = 0;
      let y = f.y;
      let kosten = 6 * Math.log(s) ** 2;
      const plaetze: Platz[] = [];
      zeilen.forEach((z, k) => {
        genau += (nat[k]! * s + CAP + REF_G) / REF_U;
        const h = f.y + Math.round(genau) - y;
        plaetze.push(...reihe(z, f.x, y, f.b, h));
        y += h;
      });
      for (const p of plaetze) {
        if (p.b < MIN_B || p.h < MIN_H) kosten += 1;
        // winzige Karten vermeiden
        kosten += 0.6 * Math.max(0, Math.log(90000 / (bildB(p.b) * Math.max(1, bildH(p.h)))));
      }
      if (!best || kosten < best.kosten) best = { kosten, plaetze };
    }
  }
  return best?.plaetze ?? [];
}

/** Freie Rechtecke eines Bandes neben den eigenen Karten (senkrechte Streifen, gleiche Nachbarn zusammengefasst) */
function freieFlaechen(eigene: Pos[], y: number, h: number): Pos[] {
  const xs = [...new Set([1, COLS + 1, ...eigene.flatMap((t) => [t.x, t.x + t.b])])].sort((a, b) => a - b);
  const out: Pos[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const [x0, x1] = [xs[i]!, xs[i + 1]!];
    let at = y;
    const luecke = (bis: number) => {
      if (bis <= at) return;
      const links = out.find((f) => f.x + f.b === x0 && f.y === at && f.h === bis - at);
      if (links) links.b += x1 - x0;
      else out.push({ x: x0, y: at, b: x1 - x0, h: bis - at });
    };
    for (const t of eigene.filter((e) => e.x < x1 && e.x + e.b > x0).sort((a, b) => a.y - b.y)) {
      luecke(t.y);
      at = t.y + t.h;
    }
    luecke(y + h);
  }
  return out;
}

/** Eine zu kleine Restfläche einer angrenzenden Karte zuschlagen, die genau an ihr anliegt */
function schliessen(plaetze: Pos[], f: Pos): boolean {
  for (const t of plaetze) {
    if (t.y === f.y && t.h === f.h && (t.x + t.b === f.x || f.x + f.b === t.x)) {
      t.x = Math.min(t.x, f.x);
      t.b += f.b;
      return true;
    }
    if (t.x === f.x && t.b === f.b && (t.y + t.h === f.y || f.y + f.h === t.y)) {
      t.y = Math.min(t.y, f.y);
      t.h += f.h;
      return true;
    }
  }
  return false;
}

/** Kleine Reste neben und zwischen den eigenen Karten eines Bandes wegziehen (dort passt keine Karte mehr hin) */
function richten(band: Platz[], y: number): number {
  for (const t of band) if (t.y - y < MIN_H) versuche(band, t, { ...t, y, h: t.h + t.y - y });
  const ende = Math.max(...band.map((t) => t.y + t.h));
  for (const t of band) if (ende - t.y - t.h < MIN_H) versuche(band, t, { ...t, h: ende - t.y });
  for (const t of [...band].sort((a, b) => a.x - b.x)) {
    const nachbarn = band.filter((o) => o !== t && o.y < t.y + t.h && t.y < o.y + o.h);
    const links = Math.max(1, ...nachbarn.filter((o) => o.x < t.x).map((o) => o.x + o.b));
    const rechts = Math.min(COLS + 1, ...nachbarn.filter((o) => o.x > t.x).map((o) => o.x));
    // erst an die Kante schieben (Größe bleibt), nur wenn beidseitig kaum Platz ist, breiter machen
    if (t.x - links < MIN_B) t.x = links;
    const rest = rechts - t.x - t.b;
    if (rest > 0 && rest < MIN_B) {
      if (t.x > links) t.x += rest;
      else t.b += rest;
    }
  }
  return ende;
}
function versuche(band: Platz[], t: Platz, neu: Platz) {
  if (!band.some((o) => o !== t && overlap(o, neu))) Object.assign(t, neu);
}

/**
 * Alle Karten anordnen. `eigen` = von Hand gesetzte Karten mit ihrem Platz (die erste hat Vorrang, wenn sich zwei
 * überlappen). Die Zeile einer eigenen Karte rastet am nächsten Reihenende ein, ihre Größe bleibt.
 */
export function anordnen(karten: Karte[], eigen: Platz[] = []): Platz[] {
  const bekannt = new Set(karten.map((k) => k.id));
  const fest: Platz[] = [];
  for (const e of eigen) {
    if (!bekannt.has(e.id) || fest.some((f) => f.id === e.id)) continue;
    const b = Math.min(COLS, Math.max(MIN_B, Math.round(e.b)));
    const p = { id: e.id, x: Math.min(COLS + 1 - b, Math.max(1, Math.round(e.x))), y: Math.max(1, Math.round(e.y)), b, h: Math.max(MIN_H, Math.round(e.h)) };
    for (let o; (o = fest.find((f) => overlap(f, p))); ) p.y = o.y + o.h;
    fest.push(p);
  }
  fest.sort((a, b) => a.y - b.y || a.x - b.x);
  let schlange = karten.filter((k) => !fest.some((f) => f.id === k.id));

  const out: Platz[] = [];
  let y = 1;
  while (fest.length) {
    // Band: eigene Karten, die deutlich nebeneinander liegen
    const band = [fest.shift()!];
    const oben = band[0]!.y;
    for (let i = 0; i < fest.length; ) {
      const t = fest[i]!;
      const unten = Math.max(...band.map((b) => b.y + b.h));
      if (unten - t.y >= 0.3 * Math.min(t.h, unten - oben)) band.push(...fest.splice(i, 1));
      else i++;
    }
    // davor so viele volle Reihen, dass das Band möglichst dort beginnt, wo Jesko die Karte hingelegt hat
    const plan = reihenPlan(schlange);
    const brauchen = freieFlaechen(band, oben, Math.max(...band.map((b) => b.y + b.h)) - oben).filter((f) => f.b >= MIN_B && f.h >= MIN_H).length;
    let n = 0;
    for (let i = 1; i <= schlange.length - brauchen; i++) {
      if (plan[i]!.schlimm < 0.6 && Math.abs(y + plan[i]!.hoehe - oben) < Math.abs(y + plan[n]!.hoehe - oben)) n = i;
    }
    out.push(...volleReihen(schlange, plan, n, y));
    schlange = schlange.slice(n);
    y += plan[n]!.hoehe;
    for (const t of band) t.y += y - oben;
    // eine tiefer liegende Karte desselben Bandes darf nichts Späteres überdecken: Späteres rückt mit
    const ende = richten(band, y);
    for (const t of fest) t.y += Math.max(0, y - oben);

    const flaechen = freieFlaechen(band, y, ende - y).sort((a, b) => a.y - b.y || a.x - b.x);
    const rest: Pos[] = [];
    let offen = flaechen.filter((f) => f.b >= MIN_B && f.h >= MIN_H).length;
    for (const f of flaechen) {
      if (f.b < MIN_B || f.h < MIN_H) {
        rest.push(f);
        continue;
      }
      offen--;
      const teil = fuellen(schlange, f, Math.max(0, schlange.length - offen));
      if (!teil.length) rest.push(f);
      band.push(...teil);
      schlange = schlange.slice(teil.length);
    }
    for (let weiter = true; weiter && rest.length; ) {
      const i = rest.findIndex((f) => schliessen(band, f));
      weiter = i >= 0;
      if (weiter) rest.splice(i, 1);
    }
    out.push(...band);
    y = ende;
  }
  out.push(...volleReihen(schlange, reihenPlan(schlange), schlange.length, y));
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

// ---------- Handy ----------
export interface HandyPlatz {
  id: string;
  /** Anteil an der Zeile (1 = volle Breite) */
  anteil: number;
  /** Seitenverhältnis des Bildes */
  ar: number;
}
/** So weit darf ein Hochformat nach vorn rücken, damit zwei nebeneinander stehen */
const WEIT = 5;
/**
 * Handy: jedes Querformat allein in voller Breite und im eigenen Format; Hochformate immer zu zweit nebeneinander,
 * gleich hoch. So sind alle Zeilen ähnlich hoch und nichts wird zum Streifen. Dafür rückt ein Hochformat höchstens ein
 * paar Plätze nach vorn; bleibt eins allein, wird es auf 4:5 beschnitten. Größen vom Computer spielen keine Rolle.
 */
export function handyAnordnung(karten: Karte[]): HandyPlatz[] {
  const schmal = karten.flatMap((k, i) => (k.ratio < 1.1 ? [i] : []));
  // beste Paare unter den schmalen Karten: möglichst alle Hochformate gepaart, möglichst wenig verschoben
  const best: { kosten: number; paar: boolean }[] = Array.from({ length: schmal.length + 1 }, () => ({ kosten: 0, paar: false }));
  for (let i = schmal.length - 1; i >= 0; i--) {
    const allein = (karten[schmal[i]!]!.ratio < 0.95 ? 10 : 4) + best[i + 1]!.kosten;
    const weit = i + 1 < schmal.length ? schmal[i + 1]! - schmal[i]! - 1 : Infinity;
    const paar = weit <= WEIT ? weit + best[i + 2]!.kosten : Infinity;
    best[i] = paar < allein ? { kosten: paar, paar: true } : { kosten: allein, paar: false };
  }
  const partner = new Map<number, number>();
  const hinten = new Set<number>();
  for (let i = 0; i < schmal.length; i++) {
    if (!best[i]!.paar) continue;
    partner.set(schmal[i]!, schmal[i + 1]!);
    hinten.add(schmal[++i]!);
  }
  const out: HandyPlatz[] = [];
  karten.forEach((k, i) => {
    if (hinten.has(i)) return;
    const j = partner.get(i);
    if (j === undefined) return void out.push({ id: k.id, anteil: 1, ar: Math.max(0.8, k.ratio) });
    const o = karten[j]!;
    const s = k.ratio + o.ratio;
    const a = Math.min(0.54, Math.max(0.46, k.ratio / s));
    out.push({ id: k.id, anteil: a, ar: a * s }, { id: o.id, anteil: 1 - a, ar: (1 - a) * s });
  });
  return out;
}

// ---------- Datei src/data/layouts/_archiv.json ----------
export interface ArchivEintrag {
  /** Anderes Titelbild des Albums (Dateiname) */
  bild?: string;
  /** Ausschnitt in Prozent */
  fokus?: [number, number];
  /** Von Hand gesetzter Platz; fehlt = automatisch */
  platz?: Pos;
}
/**
 * Datei lesen (nie Fehler werfen): Album-Ordner → eigene Einstellungen. Dateien ohne "automatik" (bis 23.12.2026) waren
 * feste Kopien der damaligen Automatik mit allen Alben: aus ihnen gelten nur Titelbild und Ausschnitt.
 */
export function leseArchiv(raw: unknown): Map<string, ArchivEintrag> {
  const out = new Map<string, ArchivEintrag>();
  const data = raw as { automatik?: unknown; kacheln?: unknown } | null;
  if (!data || !Array.isArray(data.kacheln)) return out;
  const zahl = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  for (const k of data.kacheln as Record<string, unknown>[]) {
    if (!k || typeof k !== 'object' || typeof k.album !== 'string' || out.has(k.album)) continue;
    const e: ArchivEintrag = {};
    if (typeof k.bild === 'string') e.bild = k.bild;
    if (Array.isArray(k.fokus) && k.fokus.length === 2 && k.fokus.every(zahl)) {
      e.fokus = (k.fokus as number[]).map((n) => Math.min(100, Math.max(0, n))) as [number, number];
    }
    if (data.automatik === true && zahl(k.x) && zahl(k.y) && zahl(k.b) && zahl(k.h)) e.platz = { x: k.x, y: k.y, b: k.b, h: k.h };
    out.set(k.album, e);
  }
  return out;
}
