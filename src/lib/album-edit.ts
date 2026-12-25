/**
 * Alben im Editor /gestalten/: was in der index.md steht (Einstellungen, Fotos, Videos), wie eigene Änderungen auf den
 * frisch von GitHub gelesenen Stand übertragen werden und was beim Hochladen dazukommt. Reine Rechnung, getestet in
 * tests/album.test.ts.
 */
import { stringify } from 'yaml';
import { defaultAlt, naturalSort, slugify } from '../../scripts/lib/pure.mjs';
import { editAlbum, itemId, readData, type Changes, type Data, type Item } from './album-yaml.ts';

export { slugify };

export const imagePath = (folder: string, name: string) => `/alben/${folder}/images/${name}`;
const fileOf = (p: unknown) => (typeof p === 'string' ? (p.trim().split('/').pop() ?? '') : '');

export interface FotoItem {
  typ: 'foto';
  name: string;
  alt: string;
}
export interface VideoItem {
  typ: 'video';
  /** Dateiname in public/videos/ */
  name: string;
  alt: string;
  ton: boolean;
  portfolio: boolean;
  /** Dateiname in src/assets/videos/ */
  poster?: string;
}
export type AlbumItem = FotoItem | VideoItem;
export interface Felder {
  title: string;
  description: string;
  /** JJJJ-MM-TT */
  date: string;
  datumZeigen: boolean;
  themen: string[];
  zeigen: boolean;
  /** Dateiname des Titelbilds (im Portfolio: Vorschaufoto) */
  titelbild: string;
  /** Ausschnitt des Titelbilds, wie er in der Datei steht ('' = Standard) */
  fokus: string;
  /** Fotos und Videos in der Reihenfolge der Seite */
  items: AlbumItem[];
  visibility: string;
  sammlung: boolean;
  location: string;
}

const key = (i: AlbumItem) => `${i.typ}:${i.name}`;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

export function readFelder(text: string): Felder {
  const d = readData(text);
  const images = (Array.isArray(d.images) ? d.images : []) as Data[];
  const videos = (Array.isArray(d.videos) ? d.videos : []) as Data[];
  const p = (d.portfolio ?? {}) as Data;
  const zeigen = p.zeigen === true;
  const items: AlbumItem[] = images.map((i) => ({ typ: 'foto', name: fileOf(i.file), alt: str(i.alt) }));
  // `nach` = so viele Fotos stehen davor; ohne Angabe am Ende
  const placed = videos.map((v, n) => ({ v, n, nach: typeof v.nach === 'number' ? Math.max(0, Math.min(images.length, v.nach)) : images.length }));
  placed.sort((a, b) => a.nach - b.nach || a.n - b.n);
  let shift = 0;
  for (const { v, nach } of placed) {
    items.splice(nach + shift++, 0, {
      typ: 'video',
      name: fileOf(v.datei),
      alt: str(v.alt),
      ton: v.ton === true,
      portfolio: v.portfolio === true,
      ...(fileOf(v.poster) ? { poster: fileOf(v.poster) } : {}),
    });
  }
  const names = images.map((i) => fileOf(i.file));
  const want = fileOf((zeigen ? p.vorschau : undefined) || d.cover);
  const titelbild = names.includes(want) ? want : (names[0] ?? '');
  return {
    title: str(d.title),
    description: str(d.description),
    date: str(d.date).slice(0, 10),
    datumZeigen: d.datumZeigen !== false,
    themen: (Array.isArray(d.themen) ? d.themen : []).map(str),
    zeigen,
    titelbild,
    fokus: str(images.find((i) => fileOf(i.file) === titelbild)?.focus),
    items,
    visibility: d.visibility === 'unlisted' ? 'unlisted' : 'public',
    sammlung: d.sammlung === true,
    location: str(d.location),
  };
}

/** Kopie ohne diese Fotos; war das Titelbild dabei, übernimmt das erste übrige Foto */
export function ohneFotos(f: Felder, weg: ReadonlySet<string>): Felder {
  const items = f.items.filter((i) => i.typ !== 'foto' || !weg.has(i.name));
  if (!weg.has(f.titelbild)) return { ...f, items };
  return { ...f, items, titelbild: items.find((i) => i.typ === 'foto')?.name ?? '', fokus: '' };
}

export function pruefen(f: Felder): string | null {
  if (!f.title.trim()) return 'Der Titel fehlt.';
  if (f.description.length > 300) return `Die Beschreibung ist zu lang (${f.description.length} von 300 Zeichen).`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return 'Das Datum fehlt.';
  if (!f.sammlung && !f.items.some((i) => i.typ === 'foto')) return 'Ein Album braucht mindestens ein Foto.';
  return null;
}

export interface Merged {
  /** neue index.md; unverändert, wenn es Konflikte gibt */
  text: string;
  /** Felder, die inzwischen auch anderswo geändert wurden */
  konflikte: string[];
  removedFotos: string[];
  removedVideos: VideoItem[];
}

/**
 * Eigene Änderungen (`mine` gegenüber `base`) auf den frischen Text `theirsText` übertragen. Was man selbst nicht
 * angefasst hat, bleibt, wie es dort steht; hat beides dasselbe Feld verschieden geändert, ist das ein Konflikt.
 */
export function merge(folder: string, base: Felder, mine: Felder, theirsText: string): Merged {
  const theirs = readFelder(theirsText);
  const raw = readData(theirsText);
  const konflikte: string[] = [];
  const set: Data = {};
  const portfolio: Data = {};
  const lists: Record<string, Item[]> = {};
  const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  /** true = eigener Wert muss geschrieben werden */
  const take = <T>(label: string, b: T, m: T, t: T) => {
    if (eq(m, b) || eq(m, t)) return false;
    if (eq(t, b)) return true;
    konflikte.push(label);
    return false;
  };

  if (take('Titel', base.title, mine.title, theirs.title)) set.title = mine.title;
  if (take('Beschreibung', base.description, mine.description, theirs.description)) set.description = mine.description;
  if (take('Datum', base.date, mine.date, theirs.date)) set.date = mine.date;
  if (take('Datum anzeigen', base.datumZeigen, mine.datumZeigen, theirs.datumZeigen)) set.datumZeigen = mine.datumZeigen;
  if (take('Themen', [...base.themen].sort(), [...mine.themen].sort(), [...theirs.themen].sort())) {
    lists.themen = mine.themen.map((t) => (theirs.themen.includes(t) ? { id: t } : { add: t }));
  }
  if (take('Im Portfolio anzeigen', base.zeigen, mine.zeigen, theirs.zeigen)) portfolio.zeigen = mine.zeigen;

  // Fotos und Videos: Entfernen, Beschreibungen, Reihenfolge
  const baseMap = new Map(base.items.map((i) => [key(i), i]));
  const mineMap = new Map(mine.items.map((i) => [key(i), i]));
  const theirMap = new Map(theirs.items.map((i) => [key(i), i]));
  const removed = base.items.filter((i) => !mineMap.has(key(i)));
  const gone = new Set(removed.map(key));
  const patches = new Map<string, Data>();
  for (const m of mine.items) {
    const b = baseMap.get(key(m));
    if (!b) continue;
    const t = theirMap.get(key(m));
    const fields: [string, string][] = m.typ === 'foto' ? [['alt', 'Bildbeschreibung']] : [['alt', 'Beschreibung'], ['portfolio', 'Videokachel']];
    for (const [field, label] of fields) {
      const bv = (b as unknown as Data)[field];
      const mv = (m as unknown as Data)[field];
      if (eq(bv, mv)) continue;
      if (!t) konflikte.push(`${m.name} (inzwischen entfernt)`);
      else if (take(`${label} von ${m.name}`, bv, mv, (t as unknown as Data)[field])) patches.set(key(m), { ...patches.get(key(m)), [field]: mv });
    }
  }
  const order = (list: AlbumItem[], only: Set<string>) => list.map(key).filter((k) => only.has(k));
  const common = new Set(base.items.map(key).filter((k) => mineMap.has(k)));
  const reordered = !eq(order(base.items, common), order(mine.items, common));
  let result = theirs.items.filter((i) => !gone.has(key(i)));
  if (reordered) {
    const present = new Set([...common].filter((k) => theirMap.has(k)));
    const moved = !eq(order(theirs.items, present), order(base.items, present));
    if (moved && !eq(order(theirs.items, present), order(mine.items, present))) konflikte.push('Reihenfolge');
    else {
      // eigene Reihenfolge; was inzwischen dazukam, hinten anhängen
      result = [...mine.items.filter((i) => present.has(key(i))).map((i) => theirMap.get(key(i))!), ...result.filter((i) => !common.has(key(i)))];
    }
  }
  const removedFotos = removed.filter((i) => i.typ === 'foto' && theirMap.has(key(i))).map((i) => i.name);
  const removedVideos = removed.flatMap((i) => (i.typ === 'video' && theirMap.has(key(i)) ? [theirMap.get(key(i)) as VideoItem] : []));
  const fotos = result.filter((i) => i.typ === 'foto');
  if (!fotos.length && !theirs.sammlung) konflikte.push('Das Album hätte kein Foto mehr');
  const videos = result.filter((i) => i.typ === 'video');
  const layoutChanged = reordered || removed.length > 0;

  // Titelbild und Ausschnitt
  const coverChanged = take('Titelbild', base.titelbild, mine.titelbild, theirs.titelbild);
  if (coverChanged) {
    if (!fotos.some((i) => i.name === mine.titelbild)) konflikte.push('Titelbild (Foto gibt es nicht mehr)');
    set.cover = imagePath(folder, mine.titelbild);
    if (mine.zeigen || (raw.portfolio as Data | undefined)?.vorschau !== undefined) portfolio.vorschau = imagePath(folder, mine.titelbild);
  }
  const fokusChanged = coverChanged ? mine.fokus !== base.fokus : take('Ausschnitt', base.fokus, mine.fokus, theirs.fokus);
  if (fokusChanged && mine.titelbild) {
    const k = `foto:${mine.titelbild}`;
    patches.set(k, { ...patches.get(k), focus: mine.fokus || undefined });
  }

  if (layoutChanged || patches.size) {
    lists.images = fotos.map((i) => ({ id: i.name, patch: patches.get(key(i)) }));
  }
  if (videos.length || removedVideos.length) {
    let before = 0;
    const next: Item[] = [];
    let changed = layoutChanged;
    for (const i of result) {
      if (i.typ === 'foto') before++;
      else {
        const patch = { ...patches.get(key(i)), ...(layoutChanged ? { nach: before } : {}) };
        if (Object.keys(patch).length) changed = true;
        next.push({ id: i.name, patch });
      }
    }
    if (changed) lists.videos = next;
  }

  // Verweise auf entfernte Fotos aufräumen (sonst bricht der Bau ab)
  if (removedFotos.length) {
    const gonePath = (v: unknown) => removedFotos.includes(fileOf(v));
    if (set.cover === undefined && gonePath(raw.cover)) set.cover = undefined;
    const p = (raw.portfolio ?? {}) as Data;
    if (portfolio.vorschau === undefined && gonePath(p.vorschau)) portfolio.vorschau = undefined;
    for (const [name, value] of [['portfolio.fotos', p.fotos], ['portfolio.gross', p.gross], ['mappe', raw.mappe]] as const) {
      if (Array.isArray(value) && value.some(gonePath)) lists[name] = value.filter((v) => !gonePath(v)).map((v) => ({ id: itemId(name, v) }));
    }
  }

  const changes: Changes = { set, portfolio, lists };
  return { text: konflikte.length ? theirsText : editAlbum(theirsText, changes), konflikte, removedFotos, removedVideos };
}

// ---------- Hochladen ----------
/** Freier Dateiname; `taken` enthält die vorhandenen Namen klein geschrieben und wird ergänzt */
export function uniqueName(wish: string, ext: string, taken: Set<string>): string {
  const base = slugify(wish.replace(/\.[^.]*$/, '')).slice(0, 60).replace(/-+$/, '') || (ext === 'mp4' ? 'video' : 'foto');
  let name = `${base}.${ext}`;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}.${ext}`;
  taken.add(name);
  return name;
}

export interface NewFoto {
  typ: 'foto';
  name: string;
  alt: string;
  caption?: string;
  w: number;
  h: number;
}
export interface NewVideo {
  typ: 'video';
  name: string;
  poster: string;
  alt: string;
  ton: boolean;
  portfolio: boolean;
}
export type NewItem = NewFoto | NewVideo;

/** Listeneinträge der neuen Dateien; `vorher` = Fotos, die schon im Album stehen */
function entries(folder: string, album: { title: string; date: string; location?: string }, neu: NewItem[], vorher: number) {
  const images: Data[] = [];
  const videos: Data[] = [];
  let count = vorher;
  for (const n of neu) {
    if (n.typ === 'foto') {
      count++;
      const alt = n.alt.trim() || defaultAlt({ title: album.title, index: count, width: n.w, height: n.h, location: album.location, date: album.date });
      images.push({ file: imagePath(folder, n.name), alt, ...(n.caption ? { caption: n.caption } : {}) });
    } else {
      videos.push({ datei: n.name, poster: n.poster, alt: n.alt.trim(), ton: n.ton, nach: count, ...(n.portfolio ? { portfolio: true } : {}) });
    }
  }
  return { images, videos };
}

export function addToAlbum(folder: string, text: string, neu: NewItem[]): string {
  const d = readData(text);
  const old = (name: string) => ((Array.isArray(d[name]) ? d[name] : []) as unknown[]).map((v): Item => ({ id: itemId(name, v) }));
  const { images, videos } = entries(folder, { title: str(d.title), date: str(d.date), location: str(d.location) }, neu, old('images').length);
  const lists: Record<string, Item[]> = {};
  if (images.length) lists.images = [...old('images'), ...images.map((add): Item => ({ add }))];
  if (videos.length) lists.videos = [...old('videos'), ...videos.map((add): Item => ({ add }))];
  return editAlbum(text, { lists });
}

/** index.md eines neuen, öffentlichen Albums */
export function newAlbum(folder: string, album: { title: string; date: string; themen: string[]; text?: string; beiFilm?: boolean }, neu: NewItem[]): string {
  const { images, videos } = entries(folder, album, neu, 0);
  const yaml = (o: Data) => stringify(o, { lineWidth: 0, version: '1.1' });
  return (
    '---\n' +
    yaml({ title: album.title, slug: folder }) +
    `date: ${album.date}\n` +
    yaml({
      description: album.text?.trim() ?? '',
      ...(album.beiFilm ? { beiFilm: true, datumZeigen: false } : {}),
      ...(album.themen.length ? { themen: album.themen } : {}),
      visibility: 'public',
      showExif: true,
      images,
      ...(videos.length ? { videos } : {}),
    }) +
    '---\n'
  );
}

/** meta.json (Maße, Farbe, Platzhalter, Aufnahmedaten) um neue Fotos ergänzen und entfernte streichen */
export function editMeta(text: string | null, add: Record<string, Data>, remove: string[] = []): string {
  const images: Record<string, unknown> = { ...((text ? (JSON.parse(text) as { images?: Data }).images : undefined) ?? {}), ...add };
  for (const name of remove) delete images[name];
  const sorted = Object.fromEntries(Object.entries(images).sort(([a], [b]) => naturalSort(a, b)));
  return `${JSON.stringify({ images: sorted }, null, 2)}\n`;
}
