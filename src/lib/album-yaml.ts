/**
 * Die index.md eines Albums gezielt ändern (Editor /gestalten/): nur die geänderten Zeilen werden neu geschrieben, alles
 * andere – unbekannte Felder, Kommentare, Reihenfolge, Schreibweise, Text unter dem Kopf – bleibt zeichengenau stehen.
 * Zur Sicherheit wird das Ergebnis danach gelesen und mit dem erwarteten Inhalt verglichen; passt es nicht, gibt es einen
 * Fehler statt einer kaputten Datei.
 */
import { parse, stringify } from 'yaml';

export type Data = Record<string, unknown>;

/** Eintrag einer Liste im Ergebnis: ein vorhandener (`id`, mit Änderungen `patch`) oder ein neuer (`add`) */
export type Item = { id: string; patch?: Data } | { add: unknown };
export interface Changes {
  /** Felder oben; `undefined` löscht das Feld */
  set?: Data;
  /** Felder im Block `portfolio` */
  portfolio?: Data;
  /** Listen in neuer Reihenfolge; nicht genannte Einträge fallen weg. Schlüssel z. B. "images" oder "portfolio.fotos" */
  lists?: Record<string, Item[]>;
}

/** Kennung eines Listeneintrags: Dateiname bei Fotos und Videos, sonst der Wert selbst */
export function itemId(list: string, value: unknown): string {
  const o = value as { file?: unknown; datei?: unknown } | string | null;
  const raw = typeof o === 'object' && o ? String((list === 'videos' ? o.datei : o.file) ?? '') : String(o ?? '');
  return list === 'themen' ? raw : (raw.trim().split('/').pop() ?? '');
}

const FILE = /^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n[\s\S]*)?)$/;

export function splitAlbum(text: string) {
  const m = FILE.exec(text);
  if (!m) throw new Error('Die index.md hat keinen Kopf zwischen „---“.');
  return { open: m[1]!, yaml: m[2]!, rest: m[3]! };
}
export const readData = (text: string) => (parse(splitAlbum(text).yaml) ?? {}) as Data;

// ---------- Zeilen ----------
const indentOf = (l: string) => l.length - l.trimStart().length;
const isBlank = (l: string) => !l.trim();
const isComment = (l: string) => l.trimStart().startsWith('#');
const isDash = (l: string) => /^\s*-(\s|$)/.test(l);

interface Pair {
  key: string;
  start: number;
  /** ausschließlich; Leerzeilen und Kommentare dahinter gehören nicht dazu */
  end: number;
}
const KEY = /^(?:"([^"]*)"|'([^']*)'|([^\s#'"-][^:]*?|-[^\s:][^:]*?))\s*:(?:\s|$)/;

/** Schlüssel eines Blocks mit genau `indent` Leerzeichen Einzug und die Zeilen, die zu jedem gehören */
function pairs(lines: string[], indent: number): Pair[] {
  const out: Pair[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (indentOf(l) !== indent || isBlank(l) || isComment(l)) continue;
    const m = KEY.exec(l.slice(indent));
    if (!m) continue;
    let end = i + 1;
    while (end < lines.length) {
      const n = lines[end]!;
      // Liste ohne Einzug („themen:“ / „- street“) gehört zum Schlüssel darüber
      if (!isBlank(n) && !isComment(n) && indentOf(n) <= indent && !(isDash(n) && indentOf(n) === indent)) break;
      end++;
    }
    const next = end;
    while (end > i + 1 && (isBlank(lines[end - 1]!) || (isComment(lines[end - 1]!) && indentOf(lines[end - 1]!) <= indent))) end--;
    out.push({ key: m[1] ?? m[2] ?? m[3]!, start: i, end });
    i = next - 1;
  }
  return out;
}

/** Datum ohne Anführungszeichen; Text so, dass er auch für den Bau Text bleibt (Version 1.1 setzt dafür Zeichen) */
function render(key: string, value: unknown, indent: number): string[] {
  const text =
    key === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? `${key}: ${value}\n`
      : stringify({ [key]: value }, { lineWidth: 0, version: '1.1' });
  return text
    .replace(/\n$/, '')
    .split('\n')
    .map((l) => (l ? ' '.repeat(indent) + l : l));
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && same((a as Data)[k], (b as Data)[k]));
};

/** Ein Feld in einem Block setzen, ersetzen oder löschen (ändert `lines`) */
function setPair(lines: string[], indent: number, key: string, value: unknown) {
  const all = pairs(lines, indent);
  const p = all.find((x) => x.key === key);
  if (p) {
    const old = (parse(lines.slice(p.start, p.end).map((l) => l.slice(indent)).join('\n')) as Data | null)?.[key];
    if (value !== undefined && same(old, value)) return;
    const next = value === undefined ? [] : render(key, value, indent);
    // Kommentar am Zeilenende behalten
    const comment = p.end === p.start + 1 && next.length === 1 ? /\s+#[^"']*$/.exec(lines[p.start]!)?.[0] : undefined;
    if (comment) next[0] += comment;
    lines.splice(p.start, p.end - p.start, ...next);
  } else if (value !== undefined) {
    const at = all.length ? all[all.length - 1]!.end : lines.length;
    lines.splice(at, 0, ...render(key, value, indent));
  }
}

/** Liste eines Schlüssels neu zusammensetzen; vorhandene Einträge behalten ihre Zeilen */
function setList(lines: string[], indent: number, key: string, listName: string, items: Item[]) {
  const p = pairs(lines, indent).find((x) => x.key === key);
  const block = p ? lines.slice(p.start, p.end) : [];
  const old = (p ? (parse(block.map((l) => l.slice(indent)).join('\n')) as Data)[key] : []) as unknown[] | null;
  const values = Array.isArray(old) ? old : [];
  const unchanged =
    items.length === values.length &&
    items.every((it, i) => 'id' in it && it.id === itemId(listName, values[i]) && !Object.entries(it.patch ?? {}).some(([k, v]) => !same((values[i] as Data)[k], v)));
  if (p && unchanged) return;

  // Zeilen je vorhandenem Eintrag; Kommentare davor wandern mit
  const slices: string[][] = [];
  let lead: string[] = [];
  let dash = -1;
  for (const l of block.slice(1)) {
    if (dash < 0 && isDash(l)) dash = indentOf(l);
    if (isDash(l) && indentOf(l) === dash) {
      slices.push([...lead, l]);
      lead = [];
    } else if (dash < 0 || (isComment(l) && indentOf(l) <= dash) || (isBlank(l) && lead.length)) lead.push(l);
    else {
      slices[slices.length - 1]!.push(...lead, l);
      lead = [];
    }
  }
  const tail = lead;
  // Liste in eckigen Klammern (oder leer): komplett neu schreiben
  const flow = slices.length !== values.length;
  const d = dash >= 0 ? dash : indent + 2;
  const fresh = (v: unknown) =>
    stringify([v], { lineWidth: 0, version: '1.1' })
      .replace(/\n$/, '')
      .split('\n')
      .map((l) => (l ? ' '.repeat(d) + l : l));
  const out: string[] = [];
  for (const it of items) {
    if ('add' in it) {
      out.push(...fresh(it.add));
      continue;
    }
    const n = values.findIndex((v) => itemId(listName, v) === it.id);
    if (n < 0) throw new Error(`„${it.id}“ steht nicht (mehr) in der Liste „${listName}“.`);
    const patch = Object.entries(it.patch ?? {}).filter(([k, v]) => !same((values[n] as Data)[k], v));
    if (flow) {
      out.push(...fresh(patch.length ? { ...(values[n] as Data), ...Object.fromEntries(patch) } : values[n]));
      continue;
    }
    const slice = [...slices[n]!];
    if (patch.length) {
      // „- file: …“ vorübergehend ohne Strich als Block lesen, ändern, Strich wieder setzen
      const at = slice.findIndex((l) => isDash(l) && indentOf(l) === d);
      const inner = /^\s*-\s*/.exec(slice[at]!)![0].length;
      const body = [' '.repeat(inner) + slice[at]!.slice(inner), ...slice.slice(at + 1)];
      for (const [k, v] of patch) setPair(body, inner, k, v);
      const first = body.findIndex((l) => !isBlank(l) && !isComment(l));
      body[first] = `${' '.repeat(d)}-${' '.repeat(inner - d - 1)}${body[first]!.slice(inner)}`;
      slice.splice(at, slice.length - at, ...body);
    }
    out.push(...slice);
  }
  const head = render(key, [], indent)[0]!.replace(/\s*\[\]$/, '');
  const next = items.length ? [p && !flow ? block[0]! : head, ...out, ...tail] : [`${head} []`];
  if (p) lines.splice(p.start, p.end - p.start, ...next);
  else {
    const all = pairs(lines, indent);
    lines.splice(all.length ? all[all.length - 1]!.end : lines.length, 0, ...next);
  }
}

/** Was nach den Änderungen herauskommen muss (nur zur Kontrolle) */
function expected(data: Data, c: Changes): Data {
  const out = structuredClone(data);
  const assign = (o: Data, set: Data) => {
    for (const [k, v] of Object.entries(set)) {
      if (v === undefined) delete o[k];
      else o[k] = v;
    }
  };
  assign(out, c.set ?? {});
  if (c.portfolio && Object.keys(c.portfolio).length) assign((out.portfolio ??= {}) as Data, c.portfolio);
  for (const [name, items] of Object.entries(c.lists ?? {})) {
    const [a, b] = name.split('.');
    const host = b ? (((out[a!] ??= {}) as Data)) : out;
    const key = b ?? a!;
    const old = (host[key] ?? []) as unknown[];
    host[key] = items.map((it) => {
      if ('add' in it) return it.add;
      const v = old.find((x) => itemId(key, x) === it.id);
      return it.patch ? assignCopy(v as Data, it.patch) : v;
    });
  }
  return out;
  function assignCopy(v: Data, patch: Data) {
    const o = { ...v };
    assign(o, patch);
    return o;
  }
}

/** Änderungen auf den Text der index.md anwenden */
export function editAlbum(text: string, changes: Changes): string {
  const { open, yaml, rest } = splitAlbum(text);
  const eol = open.endsWith('\r\n') ? '\r\n' : '\n';
  const lines = yaml.split(/\r?\n/);
  for (const [k, v] of Object.entries(changes.set ?? {})) setPair(lines, 0, k, v);

  /** Block unter `portfolio` als eigene Zeilen bearbeiten */
  const inPortfolio = (fn: (block: string[], indent: number) => void) => {
    const find = () => pairs(lines, 0).find((x) => x.key === 'portfolio');
    let p = find();
    if (!p || /:\s*(\{\s*\}|~|null)?\s*$/.test(lines[p.start]!) === false) {
      // fehlt oder steht in Klammern in einer Zeile: als Block neu anlegen
      const old = ((parse(yaml) as Data)?.portfolio ?? {}) as Data;
      const block = Object.keys(old).length ? render('portfolio', old, 0) : ['portfolio:'];
      if (p) lines.splice(p.start, p.end - p.start, ...block);
      else lines.push(...block);
      p = find()!;
    }
    lines[p.start] = lines[p.start]!.replace(/\s*(\{\s*\}|~|null)\s*$/, '');
    const block = lines.slice(p.start + 1, p.end);
    const first = block.find((l) => !isBlank(l) && !isComment(l));
    const indent = first ? indentOf(first) : 2;
    fn(block, indent);
    lines.splice(p.start + 1, p.end - p.start - 1, ...block);
  };
  if (changes.portfolio && Object.keys(changes.portfolio).length) {
    inPortfolio((block, indent) => {
      for (const [k, v] of Object.entries(changes.portfolio!)) setPair(block, indent, k, v);
    });
  }
  for (const [name, items] of Object.entries(changes.lists ?? {})) {
    const [a, b] = name.split('.');
    if (b) inPortfolio((block, indent) => setList(block, indent, b, b, items));
    else setList(lines, 0, a!, a!, items);
  }

  const out = open + lines.join(eol) + rest;
  if (!same(readData(out), expected(readData(text), changes))) {
    throw new Error('Die Datei ließ sich nicht sicher ändern – bitte im CMS bearbeiten.');
  }
  return out;
}
