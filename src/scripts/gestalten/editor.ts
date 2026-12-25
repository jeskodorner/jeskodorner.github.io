/**
 * Layout-Editor auf /gestalten/ (siehe pages/gestalten.astro): Alben wählen, Fotos aufs Raster (120 Schritte, lib/raster.ts)
 * ziehen, Größe, Seitenverhältnis und Ausschnitt ändern, mehrere Kacheln ausrichten, Muster (lib/muster.ts), eigene
 * Handy-Sortierung, Rückgängig, Speichern über GitHub.
 * Rechenlogik: model.ts, GitHub: github.ts, PIN-Sperre: gate.ts.
 * Gespeichertes bleibt sichtbar (Stand im Speicher und in localStorage, bis der Bau der Website neuer ist), Alben ohne
 * eigenes Layout zeigen ihre jetzige Anordnung (aus lib/auto-layout.ts), Fotos tauschen durch Darüberziehen.
 */
import {
  COLS,
  STEP,
  align,
  bottomOf,
  clamp,
  clone,
  firstFree,
  fitSize,
  fits,
  format,
  formatArchiv,
  formatPage,
  isKreisel,
  isVideo,
  mobileRows,
  nearestFree,
  overlapping,
  phoneItems,
  ratioValue,
  resize,
  sanitize,
  ordneArchiv,
  sanitizeArchiv,
  sanitizePage,
  sortTiles,
  snapLines,
  snapTo,
  startSize,
  VERHAELTNISSE,
  type Align,
  type BildKachel,
  type Foto,
  type Handle,
  type Kachel,
  type KreiselKachel,
  type PageKind,
  type Stand,
} from './model';
import { handyAnordnung } from '../../lib/archiv-auto';
import { MUSTER, avoid, muster, type MusterKey } from '../../lib/muster';
import { GAP_RATIO, MIN_SIZE, OLD_COLS, entryFor, heightFor, phoneOrder, phonePlaces, widthFor, type PhoneEntry, type Pos } from '../../lib/raster';
import { clearToken, failText, getToken, readFile, removeFile, setToken, writeFile } from './github';

interface Album {
  folder: string;
  titel: string;
  portfolio: boolean;
  mappe: string | null;
  /** Vorrangfotos („Große Fotos“) */
  gross?: string[];
  slug?: string;
  fotos: Foto[];
  /** Alle Videos des Albums (auch die, die nicht als Kachel nutzbar sind) */
  videos?: Foto[];
  layout: unknown;
  /** Automatische Anordnung wie im Portfolio (nur Alben im Portfolio), im Layout-Format */
  auto: unknown;
  /** Übersichtsseite (Archiv/Film) statt Album: `fotos` sind dann ihre Karten, `bild` ist die Kennung der Karte */
  page?: PageKind;
}

interface SeitenKarte {
  id: string;
  titel: string;
  sub: string;
  text?: string;
  cover?: string;
  thumb?: string;
  gross?: string;
  ratio: number;
  focus: [number, number];
  vorn?: boolean;
}
interface Seite {
  key: PageKind;
  folder: string;
  titel: string;
  url: string;
  cards: SeitenKarte[];
  layout: unknown;
  auto: unknown;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const data = JSON.parse($('ge-data').textContent ?? '{}') as { alben: Album[]; seiten?: Seite[]; built?: number };
const alben = data.alben ?? [];
/** Archiv und Film wie Alben behandeln: ihre Karten sind die „Fotos“ (Kennung = Ordner des Albums bzw. id des Films) */
const seiten: Album[] = (data.seiten ?? []).map((sp) => ({
  folder: sp.folder,
  titel: sp.titel,
  portfolio: false,
  mappe: sp.url,
  page: sp.key,
  layout: sp.layout,
  auto: sp.auto,
  fotos: sp.cards.map((c) => {
    // Archiv: Vorschaubild = Titelbild des Albums (aus den Fotos des Albums), Film: eigenes Vorschaubild
    const f = sp.key === 'archiv' ? alben.find((a) => a.folder === c.id)?.fotos.find((x) => x.bild === c.cover) : undefined;
    return { bild: c.id, thumb: f?.thumb ?? c.thumb ?? '', gross: f?.gross ?? c.gross ?? '', ratio: c.ratio, titel: c.titel, sub: c.sub, text: c.text, cover: c.cover, focus: c.focus, vorn: c.vorn };
  }),
}));
/** Karte, die Seite und Layout gemeinsam haben: Abstand der Beschriftung in Zellen (Archiv 1, Film 2) */
const capCells = (a: Album | undefined) => (a?.page === 'film' ? 2 : a?.page === 'archiv' ? 1 : 0);
const MIN_ROWS = 12 * STEP;
/** Ab so vielen Pixeln Abstand rastet eine Kante ein */
const SNAP_PX = 7;

// ---------- Zustand ----------
let album: Album | undefined;
let fotos = new Map<string, Foto>();
let tiles: Kachel[] = [];
/** Eigene Handy-Sortierung; null = automatisch */
let handy: PhoneEntry[] | null = null;
let baseline = '';
interface Schritt {
  tiles: Kachel[];
  handy: PhoneEntry[] | null;
}
let past: Schritt[] = [];
let future: Schritt[] = [];
/** Ausgewählte Kacheln (die erste gibt beim Angleichen das Maß vor) */
let sel: number[] = [];
// Schmale Bildschirme zeigen nur die Handy-Ansicht (das freie Layout bleibt am Computer)
const narrow = matchMedia('(max-width: 899px)');
let view: 'computer' | 'handy' = narrow.matches ? 'handy' : 'computer';
let focusMode = false;
let showGrid = true;
let picked = new Set<string>();
let busy = false;
let idCounter = 1;
const nextId = () => idCounter++;
/** Alben, für die der Stand von GitHub schon geprüft wurde */
const checked = new Set<string>();
/** Die automatische Anordnung, mit der das Album geöffnet wurde (null = es hat ein eigenes Computer-Layout) */
let autoText: string | null = null;
/** Die gespeicherte Datei enthält nur die Handy-Sortierung */
let phoneOnly = false;
const computerIsAuto = () => autoText !== null && format(tiles) === autoText && !(isArchiv() && tiles.some((t) => (t as BildKachel).eigen));
/** Inhalt der Datei, wie er jetzt gespeichert würde: ohne eigenes Computer-Layout nur die Handy-Sortierung */
const fmt = () => {
  if (album?.page) return pageText(tiles, album.page);
  return format(computerIsAuto() && (handy || phoneOnly) ? [] : tiles, handy);
};
/** Archiv: Automatik mit eigenen Größen – jede Änderung ordnet die übrigen Karten sofort neu */
const isArchiv = () => album?.page === 'archiv';
const pageText = (t: Kachel[], page: PageKind) => (page === 'archiv' ? formatArchiv(t) : formatPage(t, page));
/** Format des Titelbilds einer Archiv-Karte (eigenes oder das des Albums) */
const archivRatio = (a: Album) => {
  const by = new Map(a.fotos.map((f) => [f.bild, f.ratio]));
  return (t: BildKachel) => (t.titelbild && alben.find((x) => x.folder === t.bild)?.fotos.find((x) => x.bild === t.titelbild)?.ratio) || (by.get(t.bild) ?? 1.5);
};
const ordne = (a: Album, t: Kachel[], vorrang: number[] = []) => ordneArchiv(t, a.fotos, archivRatio(a), vorrang);
const read = (a: Album, raw: unknown): Stand =>
  a.page === 'archiv'
    ? { kacheln: ordne(a, sanitizeArchiv(raw, a.fotos.map((f) => f.bild), nextId)), handy: null, warnings: [] }
    : a.page ? { ...sanitizePage(raw, a.page, new Set(a.fotos.map((f) => f.bild)), nextId), handy: null } : sanitize(raw, a.fotos, nextId);

// ---------- Gemerkter Stand ----------
// Nach dem Speichern dauert es einige Minuten, bis die Website neu gebaut ist. Solange steckt in dieser Seite noch der alte
// Stand. Darum merken wir uns gespeicherte (und zurückgesetzte) Layouts im Speicher und in localStorage, mit Zeitstempel.
// Gilt, wenn der Eintrag neuer ist als der Bau dieser Seite; ältere Einträge sind überholt und werden verworfen.
const MERK = 'jd-gestalten-merk';
interface Merk {
  t: number;
  /** Layout (Format wie die Datei) oder null = „wieder automatisch“ */
  layout: unknown;
  quelle: 'speichern' | 'github' | 'zuruecksetzen';
  /** sha der Datei auf GitHub nach diesem Schritt; null = Datei gelöscht; fehlt = unbekannt (ältere Einträge) */
  sha?: string | null;
}
/** So lange gilt ein gemerkter Stand mit bekannter sha gegenüber einem abweichenden GitHub-Stand (Cache der API) */
const FRISCH = 10 * 60 * 1000;
const built = data.built ?? 0;
const merk = new Map<string, Merk>();
function persistMerk() {
  try {
    localStorage.setItem(MERK, JSON.stringify(Object.fromEntries(merk)));
  } catch {
    /* ohne Speicher: nur bis zum Neuladen */
  }
}
try {
  const raw = JSON.parse(localStorage.getItem(MERK) ?? '{}') as Record<string, Merk>;
  for (const [folder, m] of Object.entries(raw)) {
    if (m && typeof m.t === 'number' && m.t > built && [...alben, ...seiten].some((a) => a.folder === folder)) merk.set(folder, m);
  }
  persistMerk(); // überholte Einträge sind jetzt weg
} catch {
  /* kaputter Eintrag: ignorieren */
}
const remember = (a: Album, layout: unknown, quelle: Merk['quelle'], sha?: string | null) => {
  merk.set(a.folder, { t: Date.now(), layout, quelle, ...(sha !== undefined ? { sha } : {}) });
  persistMerk();
};
/** Das eigene Layout des Albums: gemerkter Stand, wenn er neuer ist als der Bau, sonst der eingebettete (null = keins) */
const layoutOf = (a: Album): unknown => (merk.has(a.folder) ? merk.get(a.folder)!.layout : a.layout);
const hasLayout = (a: Album) => layoutOf(a) != null;
const clock = (t: number) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

// ---------- Geometrie ----------
/** Ein altes Kästchen (1/12) in Pixeln, der Bildabstand und ein Schritt (1/120) */
let cell = 60;
let gap = 10;
let unit = 7;
const stage = $<HTMLDivElement>('ge-stage');
const scroller = $<HTMLDivElement>('ge-scroll');

function measure() {
  const w = stage.clientWidth || 600;
  cell = w / (OLD_COLS + (OLD_COLS - 1) * GAP_RATIO);
  gap = cell * GAP_RATIO;
  unit = (w + gap) / COLS;
  const pitch = unit * STEP;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pitch}" height="${pitch}"><rect x=".5" y=".5" width="${cell - 1}" height="${cell - 1}" rx="2" fill="rgba(241,235,225,.035)" stroke="rgba(241,235,225,.13)"/></svg>`;
  stage.style.backgroundImage = showGrid ? `url("data:image/svg+xml,${encodeURIComponent(svg)}")` : 'none';
  stage.style.backgroundSize = `${pitch}px ${pitch}px`;
  stage.style.setProperty('--cap', `${capPx()}px`);
}
const rectPx = (p: Pos) => ({
  left: (p.x - 1) * unit,
  top: (p.y - 1) * unit,
  width: p.b * unit - gap,
  height: p.h * unit - gap,
});
function setStageRows(rows: number) {
  stage.style.height = `${rows * unit - gap}px`;
}
const rowsFor = (extraBottom = 0) => Math.max(MIN_ROWS, bottomOf(tiles) + 3 * STEP, extraBottom + 2 * STEP);

function place(el: HTMLElement, p: Pos) {
  const r = rectPx(p);
  el.style.left = `${r.left}px`;
  el.style.top = `${r.top}px`;
  el.style.width = `${r.width}px`;
  el.style.height = `${r.height}px`;
}

// ---------- Meldungen und Fenster ----------
const statusEl = $('ge-status');
let statusTimer: number | undefined;
function say(text: string, kind: '' | 'ok' | 'err' = '', sticky = false) {
  statusEl.textContent = text;
  statusEl.className = `ge-status${kind ? ` is-${kind}` : ''}`;
  window.clearTimeout(statusTimer);
  if (text && !sticky) statusTimer = window.setTimeout(() => (statusEl.textContent = ''), kind === 'err' ? 9000 : 6000);
}

function ask(text: string, okLabel = 'OK'): Promise<boolean> {
  const dlg = $<HTMLDialogElement>('ge-ask');
  $('ge-ask-text').textContent = text;
  $('ge-ask-yes').textContent = okLabel;
  return new Promise((resolve) => {
    const done = (v: boolean) => {
      $('ge-ask-yes').onclick = null;
      $('ge-ask-no').onclick = null;
      dlg.close();
      resolve(v);
    };
    $('ge-ask-yes').onclick = () => done(true);
    $('ge-ask-no').onclick = () => done(false);
    dlg.oncancel = () => resolve(false);
    dlg.showModal();
  });
}

// ---------- Verlauf ----------
const dirty = () => Boolean(album) && fmt() !== baseline;
const snapshot = (): Schritt => ({ tiles: clone(tiles), handy: handy?.map((e) => ({ ...e })) ?? null });
const state = (s: Schritt) => JSON.stringify([format(s.tiles), s.handy, s.tiles.map((t) => [t.fest, t.verhaeltnis, (t as BildKachel).titelbild, (t as BildKachel).eigen])]);

/** Änderung übernehmen: `before` ist der Stand vor der Änderung */
function pushHistory(before: Schritt) {
  if (state(before) === state({ tiles, handy })) return;
  past.push(before);
  if (past.length > 100) past.shift();
  future = [];
}
function change(fn: () => void) {
  const before = snapshot();
  fn();
  if (isArchiv()) tiles = ordne(album!, tiles, sel);
  pushHistory(before);
  renderAll();
}
function restore(from: Schritt[], to: Schritt[]) {
  const p = from.pop();
  if (!p) return;
  to.push(snapshot());
  tiles = p.tiles;
  handy = p.handy;
  sel = sel.filter((id) => tiles.some((t) => t.id === id));
  renderAll();
}
const undo = () => restore(past, future);
const redo = () => restore(future, past);

// ---------- Albumliste ----------
const listEl = $('ge-album-list');
const searchEl = $<HTMLInputElement>('ge-search');

function renderAlbums() {
  const q = searchEl.value.trim().toLowerCase();
  listEl.textContent = '';
  const groups: [string, Album[]][] = [
    ['Seiten', seiten],
    ['Im Portfolio', alben.filter((a) => a.portfolio)],
    ['Weitere Alben', alben.filter((a) => !a.portfolio)],
  ];
  for (const [name, items] of groups) {
    const shown = items.filter((a) => !q || a.titel.toLowerCase().includes(q));
    if (!shown.length) continue;
    const h = document.createElement('div');
    h.className = 'ge-album-group';
    h.textContent = name;
    listEl.append(h);
    for (const a of shown) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ge-album-item${a === album ? ' is-current' : ''}`;
      const t = document.createElement('span');
      t.textContent = a.titel;
      const s = document.createElement('small');
      s.textContent = `${a.fotos.length} ${a.page ? 'Karten' : 'Fotos'}`;
      if (hasLayout(a)) {
        const m = document.createElement('span');
        m.className = 'ge-badge';
        // nur eine Handy-Sortierung gespeichert: das Computer-Layout ist weiter automatisch
        const own = layoutOf(a) as { kacheln?: unknown[]; handy?: unknown } | null;
        m.textContent = !a.page && own?.handy && !own.kacheln?.length ? ' · Handy sortiert' : ' · eigenes Layout';
        s.append(m);
      }
      b.append(t, s);
      b.onclick = () => void openAlbum(a);
      listEl.append(b);
    }
  }
}
searchEl.addEventListener('input', renderAlbums);

async function openAlbum(a: Album) {
  if (a === album) return;
  if (dirty() && !(await ask('Es gibt ungespeicherte Änderungen. Sie gehen verloren, wenn du das Album wechselst.', 'Verwerfen und wechseln'))) return;
  album = a;
  fotos = new Map(a.fotos.map((f) => [f.bild, f]));
  picked = new Set(a.fotos.map((f) => f.bild));
  seed = 1;
  lastMuster = undefined;
  say(load(a)[0] ?? '');
  renderAll();
  for (const cb of albumListeners) cb();
  void refreshFromGithub(a);
}

/** Stand des Albums in den Editor laden: sein Layout; ohne Computer-Layout die Anordnung, die die Website jetzt zeigt */
function load(a: Album): string[] {
  const eff = layoutOf(a);
  const own = eff != null ? read(a, eff) : undefined;
  handy = own?.handy ?? null;
  past = [];
  future = [];
  sel = [];
  if (own?.kacheln.length) {
    tiles = own.kacheln;
    autoText = null;
    phoneOnly = false;
  } else {
    tiles = a.auto ? read(a, a.auto).kacheln : [];
    autoText = tiles.length ? format(tiles) : null;
    phoneOnly = Boolean(handy);
  }
  baseline = fmt();
  return own?.warnings ?? [];
}

/**
 * Mit Schlüssel: den aktuellen Stand von GitHub holen. GitHub gewinnt immer – außer es gibt ungespeicherte Änderungen.
 * Abgeschlossene Prüfungen merkt `checked` (je Album einmal je Sitzung); wurde währenddessen das Album gewechselt oder
 * etwas verändert, gilt die Prüfung nicht als erledigt und läuft beim nächsten Öffnen erneut.
 */
const retry = new Set<string>();
/** Layout in einheitlicher Schreibweise, zum Vergleichen */
const textOf = (a: Album, raw: unknown) => {
  const st = raw == null ? undefined : read(a, raw);
  return a.page ? pageText(st?.kacheln ?? [], a.page) : format(st?.kacheln ?? [], st?.handy ?? null);
};
async function refreshFromGithub(a: Album) {
  const token = getToken();
  if (!token || checked.has(a.folder)) return;
  const r = await readFile(a.folder, token);
  if (!r.ok || a !== album || dirty()) return;
  const m = merk.get(a.folder);
  const ghSha = r.value?.sha ?? null;
  if (m && m.sha !== undefined) {
    if (m.sha === ghSha) {
      checked.add(a.folder); // GitHub hat denselben Stand wie wir
      return;
    }
    if (Date.now() - m.t < FRISCH) {
      // GitHubs Antwort kann nach dem Speichern noch den alten Stand zeigen: der gemerkte Stand gewinnt, später leise erneut prüfen
      if (!retry.has(a.folder)) {
        retry.add(a.folder);
        setTimeout(() => {
          retry.delete(a.folder);
          if (a === album) void refreshFromGithub(a);
        }, 60_000);
      }
      return;
    }
  }
  checked.add(a.folder);
  let parsed: unknown = null;
  if (r.value) {
    try {
      parsed = JSON.parse(r.value.text);
    } catch {
      return;
    }
  }
  if (textOf(a, parsed) === textOf(a, layoutOf(a))) return; // gleicher Stand wie angezeigt
  remember(a, parsed, 'github', ghSha);
  load(a);
  say('Neuerer Stand von GitHub geladen (auf der Website erst in wenigen Minuten sichtbar).', 'ok');
  renderAll();
}

// ---------- Anzeige: alles ----------
function renderAll() {
  renderAlbums();
  renderToolbar();
  renderMuster();
  renderStage();
  renderPhone();
  renderTray();
  renderSide();
}

function renderToolbar() {
  const nameEl = $('ge-album-name');
  const metaEl = $('ge-album-meta');
  nameEl.textContent = album ? album.titel : 'Kein Album gewählt';
  metaEl.textContent = '';
  if (album) {
    if (album.mappe) {
      const link = document.createElement('a');
      link.href = album.mappe;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = album.page ? 'Seite auf der Website ansehen ↗' : 'Album auf der Website ansehen ↗';
      metaEl.append(link);
    } else {
      metaEl.textContent = 'Nicht im Portfolio – das Layout wirkt erst, wenn das Album dort steht.';
    }
    if (dirty()) {
      const d = document.createElement('span');
      d.textContent = ' · ungespeicherte Änderungen';
      d.style.color = 'var(--orange)';
      metaEl.append(d);
    }
  }
  renderNote();
  const edit = Boolean(album) && view === 'computer';
  $<HTMLButtonElement>('ge-undo').disabled = !album || !past.length;
  $<HTMLButtonElement>('ge-redo').disabled = !album || !future.length;
  // Archiv: die Automatik ist das Muster
  $<HTMLButtonElement>('ge-suggest').disabled = !edit || isArchiv();
  $<HTMLButtonElement>('ge-carousel').disabled = !edit || Boolean(album?.page);
  $<HTMLButtonElement>('ge-focus-mode').disabled = !edit;
  $<HTMLButtonElement>('ge-grid').disabled = !edit;
  $<HTMLButtonElement>('ge-save').disabled = !album || busy;
  $<HTMLButtonElement>('ge-reset').disabled = !album || busy;
  $('ge-focus-mode').setAttribute('aria-pressed', String(focusMode));
  $('ge-grid').setAttribute('aria-pressed', String(showGrid));
  for (const [id, v] of [
    ['ge-view-computer', 'computer'],
    ['ge-view-handy', 'handy'],
  ] as const) {
    const b = $<HTMLButtonElement>(id);
    b.classList.toggle('is-on', view === v);
    b.setAttribute('aria-pressed', String(view === v));
    b.disabled = !album;
  }
  stage.classList.toggle('ge-focusing', focusMode);
}

/** Hinweise im Kopf der Fläche: automatische Anordnung, gespeicherter Stand noch nicht auf der Website */
function renderNote() {
  const note = $('ge-note');
  note.textContent = '';
  if (!album) return;
  const line = (text: string, cls = '') => {
    const p = document.createElement('p');
    p.textContent = text;
    if (cls) p.className = cls;
    note.append(p);
  };
  if (isArchiv()) {
    const n = tiles.filter((t) => (t as BildKachel).eigen).length;
    line(`Die Automatik ordnet alle Alben an. Was du größer ziehst oder verschiebst, bleibt so (orange Ecke), der Rest baut sich darum.${n ? ` Eigene Karten: ${n}.` : ''}`, 'is-auto');
  } else if (computerIsAuto() && !dirty() && !handy) {
    line('Automatische Anordnung – so sieht es gerade auf der Website aus. Sobald du etwas änderst und speicherst, wird es dein eigenes Layout.', 'is-auto');
  }
  if (computerIsAuto() && handy) line('Eigene Handy-Sortierung; am Computer bleibt das Album automatisch angeordnet.', 'is-auto');
  const m = merk.get(album.folder);
  if (m) {
    const was = m.quelle === 'zuruecksetzen' ? 'Zurückgesetzt' : m.quelle === 'github' ? 'Von GitHub geladen' : 'Gespeichert';
    line(`${was} um ${clock(m.t)} – auf der Website in wenigen Minuten sichtbar.`);
  }
}

// ---------- Seiten (Archiv/Film): Karten statt Fotos ----------
/** Foto der Kachel: Archiv mit eigenem Titelbild → dieses Foto des Albums, sonst das Bild der Karte */
function tileFoto(t: BildKachel): { src: string; thumb: string; ratio: number } {
  const f = fotos.get(t.bild);
  if (album?.page === 'archiv' && t.titelbild) {
    const own = alben.find((a) => a.folder === t.bild)?.fotos.find((x) => x.bild === t.titelbild);
    if (own) return { src: own.gross, thumb: own.thumb, ratio: own.ratio };
  }
  return { src: f?.gross ?? '', thumb: f?.thumb ?? '', ratio: f?.ratio ?? 1.5 };
}
/** Großes Bild der Kachel (Album: das Foto, Seite: Bild der Karte bzw. gewähltes Titelbild) */
const srcOf = (t: BildKachel) => (album?.page ? tileFoto(t).src : (fotos.get(t.bild)?.gross ?? ''));
/** Ausschnitt, den die Kachel gerade zeigt: eigener, sonst der Standard der Karte (Archiv: Ausschnitt des Titelbilds) */
const fokusOf = (t: BildKachel): [number, number] => t.fokus ?? (album?.page && !t.titelbild ? fotos.get(t.bild)?.focus : undefined) ?? [50, 50];
/** Höhe der Beschriftung in Pixeln (Archiv ≈ ½ Zelle, Film ≈ 2 Zellen) – nur Näherung der Website */
const capPx = () => (isArchiv() ? Math.max(34, cell * 0.5) : album?.page ? Math.max(capCells(album) * cell, album.page === 'film' ? 92 : 38) : 0);

// ---------- Arbeitsfläche ----------
const bad = () => overlapping(tiles);
const HANDLES: Handle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/** Stummes Video in Schleife mit Standbild */
function videoEl(f: Foto) {
  const v = document.createElement('video');
  v.src = f.video!;
  if (f.thumb) v.poster = f.gross;
  v.muted = v.loop = v.autoplay = v.playsInline = true;
  v.draggable = false;
  return v;
}

function tileEl(t: Kachel, badSet: Set<number>): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'ge-tile';
  el.dataset.id = String(t.id);
  if (sel.includes(t.id)) el.classList.add('is-selected');
  if (t.fest) el.classList.add('is-locked');
  const eigen = !isKreisel(t) && Boolean(t.eigen);
  el.classList.toggle('is-own', eigen);
  if (badSet.has(t.id)) el.classList.add('is-bad');
  place(el, t);
  if (isKreisel(t)) {
    el.classList.add('is-kreisel');
    if (t.kreisel.length) {
      const strip = document.createElement('div');
      strip.className = 'ge-strip';
      for (const f of t.kreisel) {
        const foto = fotos.get(f);
        if (!foto) continue;
        const img = new Image();
        img.src = foto.thumb;
        img.alt = '';
        img.draggable = false;
        strip.append(img);
      }
      el.append(strip);
    } else {
      const e = document.createElement('div');
      e.className = 'ge-kreisel-empty';
      e.textContent = 'Fotokreisel – Fotos aus der Leiste hineinziehen oder anklicken';
      el.append(e);
    }
    const tag = document.createElement('span');
    tag.className = 'ge-kreisel-tag';
    tag.textContent = `Fotokreisel · ${t.kreisel.length} ${t.kreisel.length === 1 ? 'Foto' : 'Fotos'}`;
    el.append(tag);
  } else if (t.video) {
    const foto = fotos.get(t.bild)!;
    const v = videoEl(foto);
    const f = fokusOf(t);
    v.style.objectPosition = `${f[0]}% ${f[1]}%`;
    const tag = document.createElement('span');
    tag.className = 'ge-kreisel-tag';
    tag.textContent = 'Video';
    el.append(v, tag);
  } else {
    const foto = fotos.get(t.bild);
    const img = new Image();
    img.src = album?.page ? tileFoto(t).src : (foto?.gross ?? '');
    img.alt = '';
    img.draggable = false;
    const f = fokusOf(t);
    img.style.objectPosition = `${f[0]}% ${f[1]}%`;
    el.append(img);
    if (album?.page && foto) {
      // Karte: unter dem Bild die Beschriftung wie auf der Seite (vereinfacht)
      el.classList.add('has-cap');
      const cap = document.createElement('div');
      cap.className = 'ge-cap';
      const title = document.createElement('strong');
      title.textContent = foto.titel ?? '';
      cap.append(title);
      for (const line of [foto.sub, album.page === 'film' ? foto.text : '']) {
        if (!line) continue;
        const p = document.createElement('span');
        p.textContent = line;
        cap.append(p);
      }
      el.append(cap);
    }
  }
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'ge-del';
  del.title = 'Entfernen (Entf)';
  del.setAttribute('aria-label', 'Kachel entfernen');
  del.textContent = '×';
  if (isArchiv()) {
    del.title = 'Größe und Platz wieder automatisch (Entf)';
    del.setAttribute('aria-label', 'Größe und Platz wieder automatisch');
  }
  if (!isArchiv() || eigen) el.append(del);
  if (t.fest) {
    const lock = document.createElement('span');
    lock.className = 'ge-lock-tag';
    lock.textContent = 'gesperrt';
    el.append(lock);
    del.remove();
  } else if (sel.length < 2) {
    for (const h of HANDLES) {
      const grip = document.createElement('span');
      grip.className = `ge-grip ge-grip--${h}`;
      grip.dataset.h = h;
      grip.title = 'Größe ändern';
      el.append(grip);
    }
  }
  return el;
}

function renderStage() {
  const on = Boolean(album) && view === 'computer';
  stage.hidden = !on;
  $('ge-none').hidden = Boolean(album);
  $('ge-hint').hidden = !(on && tiles.length === 0);
  if (!on) return;
  measure();
  setStageRows(rowsFor());
  stage.textContent = '';
  const badSet = bad();
  for (const t of tiles) stage.append(tileEl(t, badSet));
}

function updateSelectionClasses() {
  const badSet = bad();
  for (const el of stage.querySelectorAll<HTMLElement>('.ge-tile')) {
    const t = tiles.find((k) => k.id === Number(el.dataset.id));
    // Griffe hängen an der Auswahl: die Kachel neu aufbauen (das Element bleibt, damit ein Ziehen weiterläuft)
    if (t) el.replaceChildren(...tileEl(t, badSet).childNodes);
    el.classList.toggle('is-selected', sel.includes(Number(el.dataset.id)));
  }
  renderSide();
}
function select(ids: number[]) {
  sel = ids;
  updateSelectionClasses();
}
const selection = () => sel.map((id) => tiles.find((t) => t.id === id)).filter((t): t is Kachel => Boolean(t));
const selected = () => (sel.length === 1 ? selection()[0] : undefined);

// ---------- Handy: Vorschau und eigene Sortierung ----------
const phoneData = () => phoneItems(tiles, new Set(album?.gross ?? []));

/** Sortierung als Liste zum Ändern (ohne eigene: die automatische als Ausgangspunkt) */
function phoneEntries(): PhoneEntry[] {
  const { items } = phoneData();
  return phoneOrder(items, handy).map((o) => entryFor(items[o.i]!, o.breite, o.aus));
}
function editPhone(fn: (list: PhoneEntry[]) => void) {
  change(() => {
    const list = phoneEntries();
    fn(list);
    handy = list;
  });
}
const move = <T>(list: T[], from: number, to: number) => list.splice(to, 0, ...list.splice(from, 1));

function phonePic(t: Kachel): HTMLElement {
  if (isKreisel(t)) {
    const s = document.createElement('div');
    s.className = 'ge-phone-strip';
    for (const f of t.kreisel) {
      const img = new Image();
      img.src = fotos.get(f)?.thumb ?? '';
      img.alt = '';
      s.append(img);
    }
    return s;
  }
  const img = new Image();
  img.src = album?.page ? tileFoto(t).src : (fotos.get(t.bild)?.gross ?? '');
  img.alt = '';
  const f = fokusOf(t);
  img.style.objectPosition = `${f[0]}% ${f[1]}%`;
  return img;
}

function renderPhone() {
  const wrap = $('ge-phone-wrap');
  const on = Boolean(album) && view === 'handy';
  wrap.hidden = !on;
  if (!on) return;
  const phone = $('ge-phone');
  const rows = $('ge-phone-list');
  phone.textContent = '';
  rows.textContent = '';
  const page = Boolean(album!.page);
  $('ge-phone-edit').hidden = page;
  $('ge-phone-note').textContent = page
    ? isArchiv()
      ? 'So sieht es am Handy aus (nur ansehen): Querformate allein, Hochformate zu zweit, alle im eigenen Format. Die Größen vom Computer gelten hier nicht.'
      : 'So sieht es am Handy aus (nur ansehen): breite Karten allein, schmale paarweise.'
    : handy
      ? 'Deine eigene Handy-Sortierung. Am Computer ändert sich dadurch nichts.'
      : 'Automatisch sortiert. Sobald du hier etwas änderst, wird es deine eigene Handy-Sortierung.';
  const tileDiv = (t: Kachel, ar: number) => {
    const d = document.createElement('div');
    d.className = `ge-phone-tile${isKreisel(t) ? ' is-kreisel' : ''}`;
    if (!isKreisel(t)) d.style.aspectRatio = String(ar);
    d.append(phonePic(t));
    return d;
  };
  if (isArchiv()) {
    const karten = sortTiles(tiles).filter((t): t is BildKachel => !isKreisel(t));
    for (const p of handyAnordnung(karten.map((t) => ({ id: t.bild, ratio: tileFoto(t).ratio })))) {
      const box = document.createElement('div');
      box.style.gridColumn = `span ${p.anteil === 1 ? 2 : 1}`;
      const cap = document.createElement('p');
      cap.className = 'ge-phone-cap';
      cap.textContent = fotos.get(p.id)?.titel ?? '';
      box.append(tileDiv(karten.find((t) => t.bild === p.id)!, p.ar), cap);
      phone.append(box);
    }
    return;
  }
  if (page) {
    for (const row of mobileRows(tiles)) {
      for (const t of row) {
        const d = tileDiv(t, t.b / Math.max(STEP, t.h - capCells(album) * STEP));
        d.style.gridColumn = `span ${row.length === 1 ? 2 : 1}`;
        const cap = document.createElement('p');
        cap.className = 'ge-phone-cap';
        cap.textContent = fotos.get((t as BildKachel).bild)?.titel ?? '';
        const box = document.createElement('div');
        box.style.gridColumn = d.style.gridColumn;
        box.append(d, cap);
        phone.append(box);
      }
    }
    return;
  }
  const { items, tiles: list } = phoneData();
  // Videos, die nicht als Kachel im Layout stehen: auf der Website groß über den Fotos
  for (const video of tiles.some(isVideo) ? [] : album!.fotos.filter((f) => f.video)) {
    const v = videoEl(video);
    v.className = 'ge-phone-video';
    phone.append(v);
  }
  const places = phonePlaces(items, handy);
  list.forEach((t, i) => {
    const p = places[i]!;
    if (p.hidden) return;
    const d = tileDiv(t, p.ar);
    d.style.gridColumn = `span ${p.span}`;
    d.style.order = String(p.order + 1);
    phone.append(d);
  });
  if (!tiles.length) {
    const p = document.createElement('p');
    p.className = 'ge-muted';
    p.textContent = 'Noch keine Kacheln.';
    phone.append(p);
  }
  const order = phoneOrder(items, handy);
  const button = (text: string, label: string, fn: () => void, pressed?: boolean) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ge-btn';
    b.textContent = text;
    b.title = label;
    b.setAttribute('aria-label', label);
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
    b.onclick = fn;
    return b;
  };
  order.forEach((o, n) => {
    const t = list[o.i]!;
    const li = document.createElement('li');
    li.classList.toggle('is-off', o.aus);
    const grab = document.createElement('span');
    grab.className = 'ge-phone-grab';
    grab.textContent = '≡';
    const img = new Image();
    img.src = fotos.get(isKreisel(t) ? (t.kreisel[0] ?? '') : t.bild)?.thumb ?? '';
    img.alt = '';
    img.draggable = false;
    grab.append(img);
    grab.title = 'Ziehen, um die Reihenfolge zu ändern';
    grab.onpointerdown = (e) => e.button === 0 && !drag && startPhoneDrag(e, n, li, rows);
    const name = document.createElement('span');
    name.className = 'ge-phone-name';
    name.textContent = isKreisel(t) ? `Fotokreisel (${t.kreisel.length})` : t.bild;
    const up = button('↑', 'Weiter nach oben', () => editPhone((l) => move(l, n, n - 1)));
    up.disabled = n === 0;
    const down = button('↓', 'Weiter nach unten', () => editPhone((l) => move(l, n, n + 1)));
    down.disabled = n === order.length - 1;
    const width = button(o.breite === 'ganz' ? 'ganz' : 'halb', 'Breite wechseln: ganz oder halb', () =>
      editPhone((l) => (l[n]!.breite = o.breite === 'ganz' ? 'halb' : 'ganz')),
    );
    width.disabled = isKreisel(t);
    const hide = button(o.aus ? 'ausgeblendet' : 'sichtbar', 'Am Handy aus- oder einblenden', () =>
      editPhone((l) => {
        if (o.aus) delete l[n]!.aus;
        else l[n]!.aus = true;
      }),
    );
    li.append(grab, name, up, down, width, hide);
    rows.append(li);
  });
  $<HTMLButtonElement>('ge-phone-reset').disabled = !handy;
}

function startPhoneDrag(e: PointerEvent, from: number, li: HTMLElement, ul: HTMLElement) {
  const items = [...ul.children] as HTMLElement[];
  const sy = e.clientY;
  let to = from;
  let moving = false;
  const clear = () => items.forEach((x) => x.classList.remove('is-over'));
  listen(
    (ev) => {
      if (!moving && Math.abs(ev.clientY - sy) < 5) return;
      moving = true;
      li.classList.add('is-lifted');
      autoScroll(ev);
      clear();
      const at = items.findIndex((x) => ev.clientY < x.getBoundingClientRect().bottom);
      to = at < 0 ? items.length - 1 : at;
      if (to !== from) items[to]!.classList.add('is-over');
    },
    (_ev, cancelled) => {
      li.classList.remove('is-lifted');
      clear();
      if (moving && !cancelled && to !== from) editPhone((l) => move(l, from, to));
    },
  );
  e.preventDefault();
}
$('ge-phone-auto').onclick = () => {
  change(() => {
    handy = null;
    handy = phoneEntries();
  });
  say('Handy automatisch sortiert – du kannst jetzt weiter anpassen.');
};
$('ge-phone-reset').onclick = () => {
  change(() => (handy = null));
  say('Am Handy wieder automatisch. Zum Übernehmen „Speichern“.');
};

// ---------- Fotoleiste ----------
const trayEl = $('ge-tray');
function usedFiles() {
  const s = new Set<string>();
  for (const t of tiles) {
    if (isKreisel(t)) t.kreisel.forEach((f) => s.add(f));
    else s.add(t.bild);
  }
  return s;
}
function renderTray() {
  trayEl.textContent = '';
  $('ge-tray-count').textContent = album ? `(${album.fotos.length})` : '';
  const trayTitle = trayEl.parentElement?.querySelector('strong');
  if (trayTitle) trayTitle.textContent = album?.page ? 'Karten' : 'Fotos';
  if (!album) return;
  const used = usedFiles();
  for (const f of album.fotos) {
    const d = document.createElement('div');
    d.className = 'ge-thumb';
    d.dataset.bild = f.bild;
    d.classList.toggle('is-used', used.has(f.bild));
    d.classList.toggle('is-off', !picked.has(f.bild));
    // Seiten: nicht platzierte Karten (z. B. neu hochgeladene) deutlich markieren
    d.classList.toggle('is-unplaced', Boolean(album.page) && !used.has(f.bild));
    d.title = f.titel ?? f.bild;
    d.style.aspectRatio = String(f.ratio);
    const img = new Image();
    img.src = f.thumb;
    img.alt = f.titel ?? f.bild;
    img.draggable = false;
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = picked.has(f.bild);
    cb.title = 'Für die Muster verwenden';
    cb.setAttribute('aria-label', `${f.bild} für Muster verwenden`);
    cb.onchange = () => {
      if (cb.checked) picked.add(f.bild);
      else picked.delete(f.bild);
      d.classList.toggle('is-off', !cb.checked);
      renderMuster();
    };
    cb.onpointerdown = (e) => e.stopPropagation();
    d.classList.toggle('is-video', Boolean(f.video));
    d.append(img, cb);
    trayEl.append(d);
  }
}
$('ge-pick-all').onclick = () => {
  if (!album) return;
  picked = new Set(album.fotos.map((f) => f.bild));
  renderTray();
  renderMuster();
};
$('ge-pick-none').onclick = () => {
  picked = new Set();
  renderTray();
  renderMuster();
};

// ---------- Seitenfeld ----------
function renderSide() {
  const side = $('ge-side');
  side.textContent = '';
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string) => {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const btn = (text: string, fn: () => void) => {
    const b = el('button', text, 'ge-btn');
    b.type = 'button';
    b.onclick = fn;
    return b;
  };
  const t = selected();
  if (sel.length > 1) {
    side.append(el('h2', `${sel.length} Kacheln gewählt`));
    side.append(el('p', 'Gemeinsam ziehen oder mit den Pfeiltasten verschieben. Das zuerst gewählte Foto gibt Breite und Höhe vor.'));
    const groups: [string, [string, Align][]][] = [
      ['Ausrichten', [['links', 'links'], ['mittig', 'mitte'], ['rechts', 'rechts'], ['oben', 'oben'], ['Mitte (Höhe)', 'halb'], ['unten', 'unten']]],
      ['Angleichen', [['gleiche Breite', 'breite'], ['gleiche Höhe', 'hoehe']]],
    ];
    for (const [name, items] of groups) {
      side.append(el('h2', name));
      for (const [label, mode] of items) side.append(btn(label, () => alignSelection(mode)));
    }
    side.append(el('h2', 'Alle gewählten'));
    const locked = selection().every((k) => k.fest);
    side.append(btn(locked ? 'Sperre lösen' : 'Sperren', () => change(() => selection().forEach((k) => (k.fest = !locked || undefined)))));
    side.append(btn(isArchiv() ? 'Wieder automatisch' : 'Entfernen', removeSelection));
    return;
  }
  if (!t) {
    side.append(el('h2', 'So geht’s'));
    const ul = el('ul');
    for (const s of isArchiv()
      ? [
          'Alle Alben liegen automatisch in vollen Reihen, neue kommen von selbst dazu.',
          'Größer oder kleiner: Karte an einer Ecke oder Kante ziehen. Die übrigen rücken sofort nach.',
          'Verschieben: Karte anfassen und an die neue Stelle ziehen. Der Rest füllt wieder auf.',
          'Wieder automatisch: × auf der Karte oder Entf. ⌘Z nimmt den letzten Schritt zurück.',
          'Anderes Titelbild: Karte anklicken, dann rechts ein Foto des Albums wählen.',
          'Ausschnitt ändern: Alt-Taste gedrückt halten und ziehen, oder oben „Ausschnitt verschieben“ einschalten.',
        ]
      : album?.page
      ? [
          'Eine Karte aus der Leiste unten auf die Fläche ziehen (oder anklicken – dann kommt sie an den ersten freien Platz). Nicht platzierte Karten sind markiert; sie stehen auf der Website automatisch oberhalb des Layouts.',
          'Kachel anfassen und verschieben; an den Ecken und Kanten die Größe ändern. Unter dem Bild steht die Beschriftung der Karte, sie gehört dazu.',
          'Tauschen: Kachel auf eine andere Kachel ziehen – beim Darüberschweben siehst du schon, wie es nach dem Tausch aussieht.',
          'Ausschnitt ändern: Alt-Taste gedrückt halten und ziehen, oder oben „Ausschnitt verschieben“ einschalten.',
          'Pfeiltasten: 1 Schritt verschieben, mit Umschalt 10. Mit Alt: Größe ändern.',
          'Entfernen: Kachel anklicken und Entf drücken. ⌘Z nimmt den letzten Schritt zurück.',
        ]
      : [
      'Ein Foto aus der Leiste unten auf die Fläche ziehen (oder anklicken – dann kommt es an den ersten freien Platz).',
      'Kachel anfassen und verschieben; an allen Ecken und Kanten die Größe ändern. Kanten und Mitten rasten ein (orange Linien); mit gehaltener ⌘- oder Strg-Taste nicht.',
      'Umschalt-Klick wählt mehrere Kacheln: gemeinsam verschieben, ausrichten, angleichen.',
      'Pfeiltasten: 1 Schritt verschieben, mit Umschalt 10. Mit Alt: Größe ändern (mit Alt und Umschalt um 10). 120 Schritte sind die volle Breite.',
      'Ausschnitt ändern: Alt-Taste gedrückt halten und ziehen, oder oben „Ausschnitt verschieben“ einschalten.',
      'Tauschen: Kachel auf eine andere Kachel ziehen. Ein Foto aus der Leiste auf eine Kachel ziehen ersetzt deren Foto; eine Kachel auf einen Fotokreisel ziehen legt das Foto in den Kreisel.',
      'Aus dem Layout nehmen: Kachel anklicken und Entf drücken, oder das × auf der Kachel. Das Foto bleibt im Album.',
      'Ganz löschen: oben rechts „Fotos löschen“, dort beliebig viele Fotos markieren.',
      'Fotokreisel: oben „+ Fotokreisel“, Kachel anklicken, dann Fotos hineinziehen oder anklicken.',
      '⌘Z nimmt den letzten Schritt zurück.',
    ])
      ul.append(el('li', s));
    side.append(ul);
    return;
  }
  if (isKreisel(t)) {
    side.append(el('h2', 'Fotokreisel'));
    side.append(el('p', `${t.kreisel.length} ${t.kreisel.length === 1 ? 'Foto' : 'Fotos'}. Fotos aus der Leiste unten hineinziehen oder anklicken, um sie hinzuzufügen.`));
    const ul = el('ul', undefined, 'ge-krlist');
    t.kreisel.forEach((file, i) => {
      const li = el('li');
      const img = new Image();
      img.src = fotos.get(file)?.thumb ?? '';
      img.alt = file;
      li.title = 'Ziehen, um die Reihenfolge zu ändern';
      li.onpointerdown = (e) => {
        if (e.button !== 0 || drag || (e.target as HTMLElement).closest('button')) return;
        startKreiselDrag(e, t, i, li, ul);
      };
      const row = el('div');
      const left = el('button', '‹');
      left.type = 'button';
      left.title = 'Nach vorn';
      left.disabled = i === 0;
      left.onclick = () =>
        change(() => {
          const a = t.kreisel;
          [a[i - 1], a[i]] = [a[i]!, a[i - 1]!];
        });
      const del = el('button', '×');
      del.type = 'button';
      del.title = 'Aus dem Kreisel entfernen';
      del.onclick = () => change(() => t.kreisel.splice(i, 1));
      const right = el('button', '›');
      right.type = 'button';
      right.title = 'Nach hinten';
      right.disabled = i === t.kreisel.length - 1;
      right.onclick = () =>
        change(() => {
          const a = t.kreisel;
          [a[i + 1], a[i]] = [a[i]!, a[i + 1]!];
        });
      row.append(left, del, right);
      li.append(img, row);
      ul.append(li);
    });
    side.append(ul);
  } else {
    const karte = fotos.get(t.bild);
    side.append(el('h2', album?.page ? 'Karte' : t.video ? 'Video' : 'Foto'));
    const img = new Image();
    img.src = album?.page ? tileFoto(t).thumb : (karte?.thumb ?? '');
    img.alt = '';
    img.className = 'ge-side-img';
    side.append(img);
    const f = fokusOf(t);
    const dl = el('dl');
    dl.append(el('dt', album?.page ? 'Titel' : 'Datei'), el('dd', album?.page ? (karte?.titel ?? t.bild) : t.bild), el('dt', 'Ausschnitt'), el('dd', `${Math.round(f[0])} % / ${Math.round(f[1])} %`));
    side.append(dl);
    if (album?.page === 'archiv') {
      // Anderes Titelbild aus diesem Album wählen (setzt `bild`; das normale Titelbild steht wieder als „Standard“)
      const own = alben.find((a) => a.folder === t.bild);
      if (own) {
        side.append(el('h2', 'Titelbild'), el('p', 'Gilt auch für die Vorschau beim Teilen (WhatsApp, Instagram …).', 'ge-muted'));
        const grid = el('div', undefined, 'ge-pick');
        const cur = t.titelbild ?? karte?.cover;
        for (const p of own.fotos.filter((f) => !f.video)) {
          const b = el('button', undefined, 'ge-pick-item');
          b.type = 'button';
          b.title = p.bild === karte?.cover ? `${p.bild} (Standard)` : p.bild;
          b.classList.toggle('is-current', p.bild === cur);
          const pi = new Image();
          pi.src = p.thumb;
          pi.alt = p.bild;
          pi.draggable = false;
          b.append(pi);
          b.onclick = () => {
            if (p.bild === cur) return;
            change(() => {
              t.titelbild = p.bild === karte?.cover ? undefined : p.bild;
              t.fokus = undefined;
            });
          };
          grid.append(b);
        }
        side.append(grid);
      }
    }
    side.append(
      btn('Ausschnitt zurücksetzen', () =>
        change(() => {
          t.fokus = undefined;
        }),
      ),
    );
  }
  // Platz und Größe als Zahlen (120 Schritte = volle Breite), dazu das Seitenverhältnis
  const fields = el('div', undefined, 'ge-fields');
  for (const [label, key] of [['Von links', 'x'], ['Von oben', 'y'], ['Breite', 'b'], ['Höhe', 'h']] as const) {
    const wrap = el('label', label);
    const input = el('input');
    input.type = 'number';
    input.min = String(key === 'b' || key === 'h' ? MIN_SIZE : 1);
    input.step = '1';
    input.value = String(t[key]);
    input.disabled = Boolean(t.fest);
    input.dataset.feld = key;
    input.onchange = () => {
      const v = Math.round(Number(input.value));
      if (!Number.isFinite(v)) return renderSide();
      const ratio = ratioValue(t.verhaeltnis, originalRatio(t));
      const p: Pos = { x: t.x, y: t.y, b: t.b, h: t.h };
      p[key] = Math.max(key === 'b' || key === 'h' ? MIN_SIZE : 1, v);
      if (ratio && key === 'b') p.h = heightFor(p.b, ratio);
      if (ratio && key === 'h') p.b = widthFor(p.h, ratio);
      apply([{ id: t.id, ...p }]);
    };
    wrap.append(input);
    fields.append(wrap);
  }
  side.append(fields);
  const shape = el('label', 'Seitenverhältnis', 'ge-ratio');
  const select = el('select');
  for (const [value, label] of VERHAELTNISSE) {
    if (value === 'original' && isKreisel(t)) continue;
    const o = el('option', label);
    o.value = value;
    select.append(o);
  }
  select.value = t.verhaeltnis ?? '';
  select.disabled = Boolean(t.fest);
  select.onchange = () => {
    const ratio = ratioValue(select.value, originalRatio(t));
    if (!ratio) return change(() => (t.verhaeltnis = undefined));
    // Breite behalten, Höhe anpassen; ist darunter kein Platz, die Breite verkleinern
    for (let b = t.b; b >= MIN_SIZE; b--) {
      const p = { id: t.id, x: t.x, y: t.y, b, h: Math.max(MIN_SIZE, heightFor(b, ratio)) };
      if (isArchiv() || fits(tiles, [p])) {
        return change(() => Object.assign(t, p, { verhaeltnis: select.value }, isArchiv() ? { eigen: true } : {}));
      }
    }
    say('Dafür ist hier kein Platz.', 'err');
    renderSide();
  };
  shape.append(select);
  side.append(shape);
  side.append(btn(t.fest ? 'Sperre lösen' : 'Sperren', () => change(() => (t.fest = !t.fest || undefined))));
  if (!t.fest && !isArchiv()) side.append(btn(album?.page ? 'Entfernen' : 'Aus dem Layout nehmen', removeSelection));
  // Ganz aus dem Album löschen: das macht loeschen.ts, das Foto ist dort schon markiert
  if (!album?.page && !isKreisel(t) && !t.video) side.append(btn('Foto löschen …', () => document.dispatchEvent(new CustomEvent('ge-loeschen', { detail: t.bild }))));
  if (!t.fest && !isKreisel(t) && t.eigen) side.append(btn('Wieder automatisch', removeSelection));
}

/** Verhältnis des Fotos (Karte: Bildteil) */
const originalRatio = (t: Kachel) => (isKreisel(t) ? 1.5 : album?.page ? tileFoto(t).ratio : (fotos.get(t.bild)?.ratio ?? 1));

/** Archiv: Karten von Hand setzen (an den Rand begrenzt); den Rest ordnet `change` neu */
function setzeEigene(moved: (Pos & { id: number })[], list = tiles) {
  for (const m of moved) {
    const b = clamp(m.b, MIN_SIZE, COLS);
    Object.assign(list.find((t) => t.id === m.id)!, { x: clamp(m.x, 1, COLS + 1 - b), y: Math.max(1, m.y), b, h: Math.max(MIN_SIZE, m.h), eigen: true });
  }
}
/** Archiv: beim Ziehen schon zeigen, wie die übrigen Karten nachrücken */
function vorschau(moved: (Pos & { id: number })[]) {
  const probe = clone(tiles);
  setzeEigene(moved, probe);
  const ids = moved.map((m) => m.id);
  const neu = ordne(album!, probe, ids);
  for (const t of neu) {
    const d = ids.includes(t.id) ? null : tileDom(t.id);
    if (d) place(d, t);
  }
  return neu.filter((t) => ids.includes(t.id));
}

/** Neue Lagen übernehmen, wenn sie passen */
function apply(moved: (Pos & { id: number })[]) {
  if (isArchiv()) {
    change(() => setzeEigene(moved));
    return true;
  }
  if (!fits(tiles, moved)) {
    say('Dort ist kein Platz – nichts geändert.', 'err');
    renderAll();
    return false;
  }
  change(() => {
    for (const m of moved) Object.assign(tiles.find((t) => t.id === m.id)!, m);
  });
  return true;
}
function alignSelection(mode: Align) {
  const list = selection();
  const moved = align(list, mode).filter((m) => !list.find((t) => t.id === m.id)!.fest);
  apply(moved);
}

/** Fotos im Kreisel (Seitenliste) per Ziehen umsortieren */
function startKreiselDrag(e: PointerEvent, k: KreiselKachel, from: number, li: HTMLElement, ul: HTMLElement) {
  const sx = e.clientX;
  const sy = e.clientY;
  const items = [...ul.children] as HTMLElement[];
  let moving = false;
  let to = from;
  const clear = () => items.forEach((x) => x.classList.remove('is-over'));
  listen(
    (ev) => {
      if (!moving) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        moving = true;
        li.classList.add('is-lifted');
      }
      clear();
      const idx = items.indexOf(document.elementFromPoint(ev.clientX, ev.clientY)?.closest('li') as HTMLElement);
      to = idx >= 0 ? idx : from;
      if (to !== from) items[to]!.classList.add('is-over');
    },
    (_ev, cancelled) => {
      li.classList.remove('is-lifted');
      clear();
      if (moving && !cancelled && to !== from) {
        change(() => {
          const [f] = k.kreisel.splice(from, 1);
          k.kreisel.splice(to, 0, f!);
        });
      }
    },
  );
  e.preventDefault();
}

function removeIds(ids: number[]) {
  const gone = new Set(tiles.filter((t) => ids.includes(t.id) && !t.fest).map((t) => t.id));
  if (!gone.size) return say('Gesperrte Kacheln bleiben – erst die Sperre lösen.');
  if (isArchiv()) {
    // Alben verschwinden nie aus dem Archiv: die Karte geht zurück an die Automatik
    return change(() => {
      for (const t of tiles) if (gone.has(t.id)) Object.assign(t, { eigen: undefined, verhaeltnis: undefined });
    });
  }
  change(() => {
    tiles = tiles.filter((t) => !gone.has(t.id));
    sel = sel.filter((id) => !gone.has(id));
  });
}
const removeSelection = () => removeIds(sel);

// ---------- Ziehen auf der Fläche ----------
interface Drag {
  stop: () => void;
}
let drag: Drag | undefined;

function stagePoint(e: PointerEvent) {
  const r = stage.getBoundingClientRect();
  return { px: e.clientX - r.left, py: e.clientY - r.top };
}

function autoScroll(e: PointerEvent) {
  const r = scroller.getBoundingClientRect();
  if (e.clientY > r.bottom - 40) scroller.scrollTop += 18;
  else if (e.clientY < r.top + 40) scroller.scrollTop -= 18;
}

function ghostEl(): HTMLDivElement {
  let g = stage.querySelector<HTMLDivElement>('.ge-ghost');
  if (!g) {
    g = document.createElement('div');
    g.className = 'ge-ghost';
    stage.append(g);
  }
  return g;
}
const removeGhost = () => stage.querySelector('.ge-ghost')?.remove();

const tileDom = (id: number) => stage.querySelector<HTMLElement>(`.ge-tile[data-id="${id}"]`);
/** Kachel (außer `ignore`), über der der Zeiger steht (Stellen im Raster, Lücken zählen zur Zelle links/oben) */
function tileAt(px: number, py: number, ignore?: number): Kachel | undefined {
  const col = Math.floor(px / unit) + 1;
  const row = Math.floor(py / unit) + 1;
  return tiles.find((k) => k.id !== ignore && col >= k.x && col < k.x + k.b && row >= k.y && row < k.y + k.h);
}
/** Vorschau: die Kachel zeigt vorübergehend ein anderes Foto (Tausch/Ersetzen); `restorePhoto` stellt es wieder her */
function showPhoto(el: HTMLElement, src: string, fokus?: [number, number]) {
  const img = el.querySelector<HTMLImageElement>(':scope > img');
  if (!img) return;
  if (img.dataset.orig === undefined) {
    img.dataset.orig = img.src;
    img.dataset.origPos = img.style.objectPosition;
  }
  img.src = src;
  const f = fokus ?? [50, 50];
  img.style.objectPosition = `${f[0]}% ${f[1]}%`;
}
function restorePhoto(el: HTMLElement) {
  const img = el.querySelector<HTMLImageElement>(':scope > img');
  if (!img || img.dataset.orig === undefined) return;
  img.src = img.dataset.orig;
  img.style.objectPosition = img.dataset.origPos ?? '';
  delete img.dataset.orig;
  delete img.dataset.origPos;
}
/** Marker „hier wird getauscht/abgelegt“ von einer Kachel nehmen und ihr Foto zurücksetzen */
function clearMark(el: HTMLElement | null | undefined) {
  if (!el) return;
  el.classList.remove('is-swap', 'is-drop');
  restorePhoto(el);
}
/** Platzhalter zeigt ein Foto (Vorschau des Tauschs am alten Platz der gezogenen Kachel) */
function ghostPhoto(g: HTMLElement, src: string | undefined, fokus?: [number, number]) {
  g.textContent = '';
  g.classList.toggle('is-photo', Boolean(src));
  if (!src) return;
  const img = new Image();
  img.src = src;
  img.alt = '';
  img.draggable = false;
  const f = fokus ?? [50, 50];
  img.style.objectPosition = `${f[0]}% ${f[1]}%`;
  g.append(img);
}

function listen(onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent, cancelled: boolean) => void) {
  const move = (e: PointerEvent) => onMove(e);
  const up = (e: PointerEvent) => {
    finish(false, e);
  };
  const cancel = () => finish(true);
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') finish(true);
  };
  const finish = (cancelled: boolean, e?: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    drag = undefined;
    onUp(e as PointerEvent, cancelled);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
  drag = { stop: () => finish(true) };
}

stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || drag) return;
  const target = e.target as HTMLElement;
  const el = target.closest<HTMLElement>('.ge-tile');
  if (!el) {
    select([]);
    return;
  }
  const t = tiles.find((k) => k.id === Number(el.dataset.id));
  if (!t) return;
  if (target.closest('.ge-del')) return; // Klick unten
  e.preventDefault();
  (document.activeElement as HTMLElement | null)?.blur();
  if (e.shiftKey) {
    select(sel.includes(t.id) ? sel.filter((id) => id !== t.id) : [...sel, t.id]);
    return;
  }
  const handle = target.closest<HTMLElement>('.ge-grip')?.dataset.h as Handle | undefined;
  if (!sel.includes(t.id) || handle) select([t.id]);
  if (handle) startResize(e, t, el, handle);
  else if ((e.altKey || focusMode) && !isKreisel(t)) {
    select([t.id]);
    startFocus(e, t, el);
  } else startMove(e, t);
});

stage.addEventListener('click', (e) => {
  const del = (e.target as HTMLElement).closest('.ge-del');
  if (!del) return;
  const el = del.closest<HTMLElement>('.ge-tile');
  if (el) removeIds([Number(el.dataset.id)]);
});

/** Orange Hilfslinien beim Einrasten */
function guides(x?: number, y?: number) {
  stage.querySelectorAll('.ge-guide').forEach((g) => g.remove());
  for (const [line, cls, prop] of [
    [x, 'ge-guide ge-guide--v', 'left'],
    [y, 'ge-guide ge-guide--h', 'top'],
  ] as const) {
    if (line === undefined) continue;
    const g = document.createElement('div');
    g.className = cls;
    g.style[prop] = `${(line - 1) * unit - gap / 2}px`;
    stage.append(g);
  }
}
const snapping = (ev: PointerEvent) => !ev.metaKey && !ev.ctrlKey;

/** Eine oder mehrere (ausgewählte) Kacheln verschieben */
function startMove(e: PointerEvent, t: Kachel) {
  const group = selection().filter((k) => !k.fest);
  if (t.fest) {
    say('Diese Kachel ist gesperrt – rechts „Sperre lösen“.');
    return;
  }
  const startX = e.clientX;
  const startY = e.clientY;
  const scroll0 = scroller.scrollTop;
  let moved = false;
  let dx = 0;
  let dy = 0;
  let ok = true;
  const box = {
    x: Math.min(...group.map((k) => k.x)),
    y: Math.min(...group.map((k) => k.y)),
    b: Math.max(...group.map((k) => k.x + k.b)) - Math.min(...group.map((k) => k.x)),
    h: Math.max(...group.map((k) => k.y + k.h)) - Math.min(...group.map((k) => k.y)),
  };
  const lines = snapLines(tiles.filter((k) => !group.includes(k)));
  const at = () => group.map((k) => ({ id: k.id, x: k.x + dx, y: k.y + dy, b: k.b, h: k.h }));
  // Einzelne Foto-Kachel: steht der Zeiger über einer anderen Kachel, wird getauscht (Foto-Kachel) bzw. abgelegt (Kreisel)
  const tb = group.length === 1 && !isKreisel(t) && !t.video && !isArchiv() ? t : undefined;
  let hover: Kachel | undefined;
  const setHover = (k: Kachel | undefined) => {
    if (k && (k.fest || isVideo(k))) k = undefined;
    if (k?.id === hover?.id) return;
    if (hover) clearMark(tileDom(hover.id));
    hover = k;
    const o = k && tb ? tileDom(k.id) : null;
    if (!k || !tb || !o) return;
    if (isKreisel(k)) o.classList.add('is-drop');
    else {
      o.classList.add('is-swap');
      showPhoto(o, srcOf(tb), fokusOf(tb));
    }
  };
  listen(
    (ev) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      moved = true;
      autoScroll(ev);
      const px = ev.clientX - startX;
      const py = ev.clientY - startY + scroller.scrollTop - scroll0;
      for (const k of group) {
        const d = tileDom(k.id);
        if (!d) continue;
        const r = rectPx(k);
        d.classList.add('is-drag');
        d.style.left = `${r.left + px}px`;
        d.style.top = `${r.top + py}px`;
      }
      const p = stagePoint(ev);
      setHover(tb ? tileAt(p.px, p.py, t.id) : undefined);
      if (hover) {
        guides();
        // Tausch-Vorschau: am alten Platz der gezogenen Kachel erscheint das Foto der anderen Kachel
        if (tb && !isKreisel(hover)) {
          const g = ghostEl();
          g.classList.remove('is-bad');
          place(g, t);
          ghostPhoto(g, srcOf(hover), fokusOf(hover));
        } else removeGhost();
        return;
      }
      dx = clamp(Math.round(px / unit), 1 - box.x, COLS + 1 - box.x - box.b);
      dy = Math.max(Math.round(py / unit), 1 - box.y);
      let gx: number | undefined;
      let gy: number | undefined;
      if (snapping(ev)) {
        const max = Math.max(1, SNAP_PX / unit);
        const sx = snapTo([box.x + dx, box.x + box.b / 2 + dx, box.x + box.b + dx], lines.x, max);
        const sy = snapTo([box.y + dy, box.y + box.h / 2 + dy, box.y + box.h + dy], lines.y, max);
        if (box.x + dx + sx.d >= 1 && box.x + box.b + dx + sx.d <= COLS + 1) {
          dx += sx.d;
          gx = sx.line;
        }
        if (box.y + dy + sy.d >= 1) {
          dy += sy.d;
          gy = sy.line;
        }
      }
      guides(gx, gy);
      const ziel = isArchiv() ? vorschau(at()) : at();
      ok = isArchiv() || fits(tiles, ziel);
      stage.querySelectorAll('.ge-ghost').forEach((g) => g.remove());
      for (const m of ziel) {
        const g = document.createElement('div');
        g.className = `ge-ghost${ok ? '' : ' is-bad'}`;
        place(g, m);
        stage.append(g);
      }
      setStageRows(rowsFor(box.y + dy + box.h - 1));
    },
    (_ev, cancelled) => {
      stage.querySelectorAll('.ge-ghost').forEach((g) => g.remove());
      guides();
      const h = hover;
      if (h) clearMark(tileDom(h.id));
      hover = undefined;
      if (!moved) {
        if (sel.length > 1) select([t.id]);
        return;
      }
      if (!cancelled && h && tb) {
        if (isKreisel(h)) {
          if (h.kreisel.includes(tb.bild)) {
            say('Dieses Foto ist schon im Kreisel.');
            renderStage();
            return;
          }
          change(() => {
            h.kreisel.push(tb.bild);
            tiles = tiles.filter((k) => k.id !== tb.id);
            sel = [h.id];
          });
          return;
        }
        // Tausch: Plätze und Größen bleiben, die Fotos wechseln; der Ausschnitt wandert mit dem Foto
        change(() => {
          [tb.bild, h.bild] = [h.bild, tb.bild];
          [tb.fokus, h.fokus] = [h.fokus, tb.fokus];
          [tb.titelbild, h.titelbild] = [h.titelbild, tb.titelbild];
        });
        return;
      }
      if (!cancelled && (dx || dy)) {
        if (ok) {
          apply(at());
          return;
        }
        say('Dort liegt schon eine andere Kachel – zurückgesprungen.', 'err');
      }
      renderStage();
    },
  );
}

function startResize(e: PointerEvent, t: Kachel, el: HTMLElement, handle: Handle) {
  const sx = e.clientX;
  const sy = e.clientY;
  const scroll0 = scroller.scrollTop;
  const start = { x: t.x, y: t.y, b: t.b, h: t.h };
  const ratio = ratioValue(t.verhaeltnis, originalRatio(t));
  const lines = snapLines(tiles.filter((k) => k.id !== t.id));
  let target: Pos = start;
  let ok = true;
  listen(
    (ev) => {
      autoScroll(ev);
      let dx = Math.round((ev.clientX - sx) / unit);
      let dy = Math.round((ev.clientY - sy + scroller.scrollTop - scroll0) / unit);
      let gx: number | undefined;
      let gy: number | undefined;
      if (snapping(ev)) {
        const max = Math.max(1, SNAP_PX / unit);
        // nur die gezogenen Kanten rasten ein
        if (handle.includes('e') || handle.includes('w')) {
          const r = snapTo([(handle.includes('e') ? start.x + start.b : start.x) + dx], lines.x, max);
          dx += r.d;
          gx = r.line;
        }
        if (handle.includes('n') || handle.includes('s')) {
          const r = snapTo([(handle.includes('s') ? start.y + start.h : start.y) + dy], lines.y, max);
          dy += r.d;
          gy = r.line;
        }
      }
      target = resize(start, handle, dx, dy, ratio);
      if (gx !== undefined && gx !== target.x && gx !== target.x + target.b) gx = undefined;
      if (gy !== undefined && gy !== target.y && gy !== target.y + target.h) gy = undefined;
      guides(gx, gy);
      ok = isArchiv() || fits(tiles, [{ id: t.id, ...target }]);
      if (isArchiv()) vorschau([{ id: t.id, ...target }]);
      place(el, target);
      el.classList.toggle('is-bad', !ok);
      setStageRows(rowsFor(target.y + target.h - 1));
    },
    (_ev, cancelled) => {
      guides();
      if (!cancelled && (['x', 'y', 'b', 'h'] as const).some((k) => target[k] !== start[k])) {
        if (ok) {
          apply([{ id: t.id, ...target }]);
          return;
        }
        say('So groß geht es nicht – dort liegt schon eine andere Kachel.', 'err');
      }
      renderStage();
    },
  );
}

function startFocus(e: PointerEvent, t: BildKachel, el: HTMLElement) {
  const foto = fotos.get(t.bild);
  const img = el.querySelector<HTMLElement>(':scope > img, :scope > video');
  if (!foto || !img) return;
  const before = snapshot();
  const r0 = rectPx(t);
  // Karte (Archiv/Film): das Bild füllt nur den Teil über der Beschriftung
  const r = { width: r0.width, height: Math.max(1, r0.height - capPx()) };
  const ratio = album?.page ? tileFoto(t).ratio : foto.ratio;
  // Foto füllt die Kachel (cover): wie viel ragt über?
  const imgW = Math.max(r.width, r.height * ratio);
  const imgH = Math.max(r.height, r.width / ratio);
  const overX = imgW - r.width;
  const overY = imgH - r.height;
  const start = fokusOf(t);
  const sx = e.clientX;
  const sy = e.clientY;
  let now: [number, number] = [start[0], start[1]];
  listen(
    (ev) => {
      now = [
        overX > 0.5 ? clamp(start[0] - ((ev.clientX - sx) / overX) * 100, 0, 100) : start[0],
        overY > 0.5 ? clamp(start[1] - ((ev.clientY - sy) / overY) * 100, 0, 100) : start[1],
      ];
      img.style.objectPosition = `${now[0]}% ${now[1]}%`;
    },
    (_ev, cancelled) => {
      if (cancelled) {
        renderStage();
        return;
      }
      const f: [number, number] = [Math.round(now[0]), Math.round(now[1])];
      if (f[0] !== Math.round(start[0]) || f[1] !== Math.round(start[1])) {
        // Album: 50/50 ist der Standard und wird nicht gespeichert. Seite: Standard ist der Ausschnitt der Karte.
        const def: [number, number] = album?.page && !t.titelbild ? (foto.focus ?? [50, 50]) : [50, 50];
        t.fokus = f[0] === Math.round(def[0]) && f[1] === Math.round(def[1]) ? undefined : f;
        pushHistory(before);
      }
      renderAll();
    },
  );
}

// ---------- Fotos aus der Leiste ----------
/** Startgröße einer neuen Kachel; bei Karten kommt Platz für die Beschriftung dazu */
function startSizeFor(ratio: number): [number, number] {
  const [b, h] = startSize(ratio);
  return [b, h + capCells(album) * STEP];
}
const tileFor = (id: number, file: string, pos: Pos): BildKachel => ({ id, bild: file, ...(fotos.get(file)?.video ? { video: true } : {}), ...pos });

function addPhoto(file: string): boolean {
  const foto = fotos.get(file);
  if (!foto) return false;
  if ((album?.page || foto.video) && usedFiles().has(file)) {
    // Jede Karte (und das Video) gibt es nur einmal: die vorhandene Kachel zeigen
    const have = tiles.find((k) => !isKreisel(k) && k.bild === file);
    if (have) select([have.id]);
    say(foto.video ? 'Das Video steht schon auf der Fläche.' : 'Diese Karte steht schon auf der Fläche.');
    return false;
  }
  const [b, h] = startSizeFor(foto.ratio);
  const id = nextId();
  change(() => {
    tiles.push(tileFor(id, file, { ...firstFree(tiles, b, h), b, h }));
    sel = [id];
  });
  return true;
}
function addToKreisel(k: KreiselKachel, file: string) {
  if (fotos.get(file)?.video) return say('In den Fotokreisel gehen nur Fotos.');
  if (k.kreisel.includes(file)) {
    say('Dieses Foto ist schon im Kreisel.');
    return;
  }
  change(() => k.kreisel.push(file));
}

trayEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || drag || view !== 'computer') return;
  const th = (e.target as HTMLElement).closest<HTMLElement>('.ge-thumb');
  if (!th || (e.target as HTMLElement).tagName === 'INPUT') return;
  const file = th.dataset.bild!;
  const foto = fotos.get(file);
  if (!foto) return;
  const sx = e.clientX;
  const sy = e.clientY;
  let flying: HTMLImageElement | undefined;
  let dropTile: HTMLElement | undefined;
  let spot: { x: number; y: number; b: number; h: number; ok: boolean } | undefined;
  const [b, h] = startSizeFor(foto.ratio);
  listen(
    (ev) => {
      if (!flying) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        flying = new Image();
        flying.src = foto.thumb;
        flying.className = 'ge-flying';
        document.body.append(flying);
      }
      flying.style.left = `${ev.clientX}px`;
      flying.style.top = `${ev.clientY}px`;
      autoScroll(ev);
      clearMark(dropTile);
      dropTile = undefined;
      spot = undefined;
      const over = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const tileOver = over?.closest<HTMLElement>('.ge-tile');
      const tk = tileOver ? tiles.find((k) => k.id === Number(tileOver.dataset.id)) : undefined;
      if (isArchiv()) return; // alle Karten liegen schon auf der Fläche
      if (tileOver && tk && !tk.fest && !isVideo(tk) && !(foto.video && !isKreisel(tk))) {
        // Kreisel: Foto hineinlegen; Foto-Kachel: deren Foto ersetzen (Vorschau sofort)
        dropTile = tileOver;
        if (isKreisel(tk)) tileOver.classList.add('is-drop');
        else {
          tileOver.classList.add('is-swap');
          showPhoto(tileOver, foto.gross, foto.focus);
        }
        removeGhost();
        return;
      }
      const r = stage.getBoundingClientRect();
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom || stage.hidden) {
        removeGhost();
        return;
      }
      const p = stagePoint(ev);
      const x = clamp(Math.round(p.px / unit - b / 2) + 1, 1, COLS - b + 1);
      const y0 = Math.max(1, Math.round(p.py / unit - h / 2) + 1);
      const cursorRow = Math.floor(p.py / unit) + 1;
      // Liegt dort schon etwas, die Kachel so weit nach unten schieben, dass der Mauszeiger noch auf ihr liegt
      let y = y0;
      let fit = fitSize(tiles, x, y, b, h);
      while (!fit && y < cursorRow) {
        y++;
        fit = fitSize(tiles, x, y, b, h);
      }
      // Passt die Startgröße dort nicht, eine kleinere nehmen (gleiches Seitenverhältnis); sonst rot
      // sonst den nächstgelegenen freien Platz anbieten
      spot = fit ? { x, y, b: fit.b, h: fit.h, ok: true } : { ...nearestFree(tiles, b, h, x, y0), b, h, ok: true };
      const g = ghostEl();
      g.classList.toggle('is-bad', !spot.ok);
      place(g, spot);
      setStageRows(rowsFor(y + spot.h - 1));
    },
    (ev, cancelled) => {
      flying?.remove();
      const dropK = dropTile ? tiles.find((q) => q.id === Number(dropTile!.dataset.id)) : undefined;
      clearMark(dropTile);
      removeGhost();
      if (cancelled) {
        renderStage();
        return;
      }
      if (!flying) {
        // Klick ohne Ziehen
        const one = selected();
        if (one && isKreisel(one)) addToKreisel(one, file);
        else addPhoto(file);
        return;
      }
      if (dropK) {
        if (isKreisel(dropK)) addToKreisel(dropK, file);
        else if (dropK.bild !== file) {
          if ((album?.page || foto.video) && usedFiles().has(file)) {
            say('Steht schon auf der Fläche – zum Tauschen eine Kachel auf die andere ziehen.', 'err');
            renderStage();
            return;
          }
          change(() => {
            dropK.bild = file;
            dropK.fokus = undefined;
            dropK.titelbild = undefined;
            sel = [dropK.id];
          });
        }
        return;
      }
      if (spot) {
        if ((album?.page || foto.video) && usedFiles().has(file)) {
          say('Steht schon auf der Fläche.', 'err');
          renderStage();
          return;
        }
        if (spot.ok) {
          const s = spot;
          const id = nextId();
          change(() => {
            tiles.push(tileFor(id, file, { x: s.x, y: s.y, b: s.b, h: s.h }));
            sel = [id];
          });
        } else say('Dort ist kein Platz. Foto an eine freie Stelle ziehen – oder einfach anklicken, dann kommt es an den ersten freien Platz.', 'err');
        renderStage();
        return;
      }
      void ev;
      renderStage();
    },
  );
  e.preventDefault();
});

// ---------- Knöpfe oben ----------
$('ge-undo').onclick = undo;
$('ge-redo').onclick = redo;
$('ge-view-computer').onclick = () => setView('computer');
$('ge-view-handy').onclick = () => setView('handy');
function setView(v: 'computer' | 'handy') {
  view = v;
  renderAll();
}
narrow.addEventListener('change', () => narrow.matches && setView('handy'));
$('ge-focus-mode').onclick = () => {
  focusMode = !focusMode;
  renderToolbar();
};
$('ge-grid').onclick = () => {
  showGrid = !showGrid;
  renderToolbar();
  renderStage();
};
$('ge-carousel').onclick = () => {
  const pos = firstFree(tiles, COLS, 4 * STEP);
  const id = nextId();
  change(() => {
    tiles.push({ id, kreisel: [], x: 1, y: pos.y, b: COLS, h: 4 * STEP });
    sel = [id];
  });
  say('Der Fotokreisel ist ausgewählt: Fotos aus der Leiste hineinziehen oder anklicken.');
};

// ---------- Muster ----------
let musterOpen = false;
let seed = 1;
let lastMuster: MusterKey | undefined;

/** Fotos für die Muster: angehakt und nicht schon in einer gesperrten Kachel */
function musterItems() {
  const locked = new Set(tiles.filter((t) => t.fest).flatMap((t) => (isKreisel(t) ? t.kreisel : [t.bild])));
  const big = new Set(album?.gross ?? []);
  return (album?.fotos ?? []).filter((f) => picked.has(f.bild) && !locked.has(f.bild)).map((f) => ({ id: f.bild, ratio: f.ratio, prio: big.has(f.bild), dunkel: f.dunkel }));
}
const arrange = (key: MusterKey) =>
  avoid(
    muster(key, musterItems(), seed, capCells(album) * STEP),
    tiles.filter((t) => t.fest),
  );

function renderMuster() {
  const box = $('ge-muster');
  box.hidden = !musterOpen || !album || isArchiv() || view !== 'computer';
  if (box.hidden) return;
  const list = $('ge-muster-list');
  list.textContent = '';
  const none = !musterItems().length;
  for (const m of MUSTER) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `ge-muster-item${lastMuster === m.key ? ' is-current' : ''}`;
    b.dataset.muster = m.key;
    b.disabled = none;
    const rects = none ? [] : arrange(m.key);
    const h = Math.max(COLS, ...rects.map((r) => r.y + r.h - 1));
    const fixed = tiles.filter((t) => t.fest);
    // Vorschau: die obersten beiden „Bildschirme“, damit auch bei vielen Fotos etwas zu erkennen ist
    const view_ = Math.min(h, COLS * 1.5);
    b.innerHTML = `<svg viewBox="0 0 ${COLS} ${view_}" preserveAspectRatio="xMidYMin meet" aria-hidden="true">${[...rects, ...fixed]
      .map((r) => `<rect x="${r.x - 1}" y="${r.y - 1}" width="${Math.max(1, r.b - 1.5)}" height="${Math.max(1, r.h - 1.5)}"/>`)
      .join('')}</svg><span>${m.name}</span>`;
    b.onclick = () => applyMuster(m.key);
    list.append(b);
  }
}
function applyMuster(key: MusterKey) {
  lastMuster = key;
  // Ausschnitte der Fotos, die schon lagen, bleiben erhalten
  const fokus = new Map(tiles.flatMap((t) => (!isKreisel(t) && t.fokus ? [[t.bild, t.fokus] as const] : [])));
  const cover = new Map(tiles.flatMap((t) => (!isKreisel(t) && t.titelbild ? [[t.bild, t.titelbild] as const] : [])));
  const made = arrange(key);
  change(() => {
    tiles = [
      ...tiles.filter((t) => t.fest),
      ...made.map((r) => ({ ...tileFor(nextId(), r.id, { x: r.x, y: r.y, b: r.b, h: r.h }), fokus: fokus.get(r.id), titelbild: cover.get(r.id) })),
    ];
    sel = [];
  });
}
$('ge-suggest').onclick = () => {
  musterOpen = !musterOpen;
  $('ge-suggest').setAttribute('aria-expanded', String(musterOpen));
  renderMuster();
};
$('ge-muster-next').onclick = () => {
  seed++;
  if (lastMuster) applyMuster(lastMuster);
  else renderMuster();
};

// ---------- Tastatur ----------
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' && (e.target as HTMLInputElement).type !== 'checkbox') return;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || document.querySelector('dialog[open]')) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
    return;
  }
  if (view !== 'computer' || !album) return;
  if (e.key === 'Escape') {
    select([]);
    return;
  }
  if (!sel.length) return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    removeSelection();
    return;
  }
  const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const v = d[e.key];
  if (!v || mod) return;
  e.preventDefault();
  const n = e.shiftKey ? STEP : 1;
  const list = selection().filter((t) => !t.fest);
  if (!list.length) return say('Gesperrte Kacheln bleiben – erst die Sperre lösen.');
  const moved = list.map((t) => {
    if (!e.altKey) return { id: t.id, x: t.x + v[0] * n, y: t.y + v[1] * n, b: t.b, h: t.h };
    const ratio = ratioValue(t.verhaeltnis, originalRatio(t));
    return { id: t.id, ...resize(t, v[0] ? 'e' : 's', v[0] * n, v[1] * n, ratio) };
  });
  apply(moved);
});

window.addEventListener('beforeunload', (e) => {
  if (dirty()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

window.addEventListener('resize', () => {
  if (album && view === 'computer') renderStage();
});
if ('ResizeObserver' in window) new ResizeObserver(() => album && view === 'computer' && !drag && renderStage()).observe(scroller);

// ---------- GitHub: Schlüssel ----------
const keyDialog = $<HTMLDialogElement>('ge-key-dialog');
const keyInput = $<HTMLInputElement>('ge-key-input');
let afterKey: (() => void) | undefined;
function openKey(then?: () => void) {
  afterKey = then;
  keyInput.value = '';
  $('ge-key-state').textContent = getToken() ? 'Ein Schlüssel ist in diesem Browser gespeichert.' : 'Noch kein Schlüssel gespeichert.';
  keyDialog.showModal();
}
$('ge-key-open').onclick = () => openKey();
$('ge-key-cancel').onclick = () => keyDialog.close();
$('ge-key-remove').onclick = () => {
  clearToken();
  $('ge-key-state').textContent = 'Der Schlüssel wurde aus diesem Browser entfernt.';
  checked.clear();
};
$('ge-key-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = keyInput.value.trim();
  if (!v) {
    $('ge-key-state').textContent = 'Bitte den Schlüssel einfügen.';
    return;
  }
  setToken(v);
  keyInput.value = '';
  keyDialog.close();
  say('Schlüssel gemerkt.', 'ok');
  if (album) void refreshFromGithub(album);
  const f = afterKey;
  afterKey = undefined;
  f?.();
});

// ---------- GitHub: Speichern ----------
function setBusy(v: boolean) {
  busy = v;
  renderToolbar();
}

async function save() {
  if (!album) return;
  if (!tiles.length && !handy) {
    setView('computer');
    say('Noch keine Kachel auf der Fläche. Fotos hineinziehen – oder „Wieder automatisch“ wählen, wenn die Anordnung automatisch sein soll.', 'err');
    return;
  }
  if (overlapping(tiles).size) {
    say('Einige Kacheln überlappen sich (rot markiert). Bitte erst auseinanderschieben.', 'err');
    return;
  }
  if (tiles.some((t) => isKreisel(t) && !t.kreisel.length)) {
    say('Ein Fotokreisel ist noch leer. Bitte Fotos hineinlegen oder ihn entfernen.', 'err');
    return;
  }
  const token = getToken();
  if (!token) {
    say('Zum Speichern fehlt noch der GitHub-Schlüssel.', 'err');
    openKey(() => void save());
    return;
  }
  const a = album;
  const text = fmt();
  setBusy(true);
  say('Speichere …');
  const m0 = merk.get(a.folder);
  // Wurde dieses Layout inzwischen anderswo gespeichert (z. B. am Handy sortiert), nicht ungefragt überschreiben
  const mayReplace = async (now: string | null) => {
    let raw: unknown = null;
    try {
      raw = now ? JSON.parse(now) : null;
    } catch {
      /* unlesbar: nachfragen */
      raw = {};
    }
    if (textOf(a, raw) === textOf(a, layoutOf(a)) || (now && textOf(a, raw) === text)) return true;
    return ask(`„${a.titel}“ wurde inzwischen anderswo geändert (z. B. am Handy). Mit deinem Stand hier überschreiben?`, 'Überschreiben');
  };
  const r = await writeFile(a.folder, a.titel, text, token, m0 && m0.sha !== undefined && Date.now() - m0.t < FRISCH ? m0.sha : undefined, mayReplace);
  setBusy(false);
  if (!r.ok) {
    if (r.kind === 'conflict') {
      // Unser gemerkter Stand ist überholt: nach dem Neuladen gilt der von GitHub
      merk.delete(a.folder);
      checked.delete(a.folder);
      persistMerk();
    }
    say(failText(r), 'err', true);
    return;
  }
  remember(a, JSON.parse(text), 'speichern', r.value.sha ?? undefined);
  checked.add(a.folder);
  if (a === album) {
    baseline = text;
    const st = read(a, JSON.parse(text));
    phoneOnly = !st.kacheln.length;
    if (!phoneOnly && !isArchiv()) autoText = null;
  }
  say('Gespeichert. In etwa 3–5 Minuten ist es auf der Website zu sehen.', 'ok', true);
  renderAll();
}
$('ge-save').onclick = () => void save();

$('ge-reset').onclick = async () => {
  if (!album) return;
  const a = album;
  const token = getToken();
  if (!token) {
    say('Dafür fehlt noch der GitHub-Schlüssel.', 'err');
    openKey();
    return;
  }
  if (!(await ask(`Das gespeicherte Layout von „${a.titel}“ wird gelöscht. Danach ordnet die Website die Fotos wieder automatisch an.`, 'Wieder automatisch'))) return;
  setBusy(true);
  say('Setze zurück …');
  const m0 = merk.get(a.folder);
  const r = await removeFile(a.folder, a.titel, token, m0 && m0.sha !== undefined && Date.now() - m0.t < FRISCH ? m0.sha : undefined);
  setBusy(false);
  if (!r.ok) {
    say(failText(r), 'err', true);
    return;
  }
  remember(a, null, 'zuruecksetzen', null);
  // Ohne eigenes Layout zeigt die Website wieder die automatische Anordnung – die zeigen wir auch
  if (a === album) load(a);
  say(
    r.value === 'nichts'
      ? 'Es war kein eigenes Layout gespeichert – die Anordnung ist schon automatisch.'
      : 'Zurückgesetzt. In etwa 3–5 Minuten ordnet die Website dieses Album wieder automatisch an.',
    'ok',
    true,
  );
  renderAll();
};

// ---------- Schnittstelle für weitere Bausteine (Hochladen, Album-Einstellungen) ----------
// Sie kommen als eigene Skripte dazu, hängen ihr Feld in #ge-slot-tools bzw. #ge-slot-album und nutzen nur dies:
const albumListeners: (() => void)[] = [];
export const editorApi = {
  album: () => album && { folder: album.folder, titel: album.titel, portfolio: album.portfolio, fotos: album.fotos },
  /** Alle Alben dieser Seite (für Namensprüfungen und Vorschaubilder) */
  albums: () => alben.map((a) => ({ folder: a.folder, titel: a.titel, slug: a.slug ?? a.folder, fotos: a.fotos, videos: a.videos ?? [] })),
  onAlbum: (cb: () => void) => void albumListeners.push(cb),
  /** Neu hochgeladenes Foto (oder Video) in die Fotoleiste aufnehmen */
  addVideo(folder: string, video: Foto) {
    const a = alben.find((x) => x.folder === folder);
    if (a && !a.videos?.some((v) => v.bild === video.bild)) (a.videos ??= []).push(video);
  },
  addFoto(folder: string, foto: Foto) {
    const a = alben.find((x) => x.folder === folder);
    if (!a || a.fotos.some((f) => f.bild === foto.bild)) return;
    a.fotos.push(foto);
    if (a !== album) return renderAlbums();
    fotos.set(foto.bild, foto);
    picked.add(foto.bild);
    renderAll();
  },
  /** Neu angelegtes Album in die Liste aufnehmen und öffnen */
  addAlbum(neu: { folder: string; titel: string; fotos: Foto[]; videos: Foto[] }) {
    if (alben.some((a) => a.folder === neu.folder)) return;
    const a: Album = { ...neu, slug: neu.folder, portfolio: false, mappe: null, layout: null, auto: null };
    alben.push(a);
    renderAlbums();
    void openAlbum(a);
  },
  /** Nach den Album-Einstellungen: Titel, Portfolio, Reihenfolge und entfernte Fotos/Videos übernehmen */
  updateAlbum(folder: string, neu: { titel: string; portfolio: boolean; fotos: Foto[]; videos: Foto[] }) {
    const a = alben.find((x) => x.folder === folder);
    if (!a) return;
    Object.assign(a, neu);
    if (a !== album) return renderAlbums();
    const clean = !dirty();
    fotos = new Map(a.fotos.map((f) => [f.bild, f]));
    picked = new Set([...picked].filter((b) => fotos.has(b)));
    for (const f of a.fotos) picked.add(f.bild);
    tiles = tiles.flatMap<Kachel>((t) => {
      if (!isKreisel(t)) return fotos.has(t.bild) ? [t] : [];
      const kreisel = t.kreisel.filter((b) => fotos.has(b));
      return kreisel.length ? [{ ...t, kreisel }] : [];
    });
    sel = [];
    past = [];
    future = [];
    if (clean) baseline = fmt();
    renderAll();
  },
  say,
  ask,
  openKey,
};

// ---------- Start ----------
renderAll();
