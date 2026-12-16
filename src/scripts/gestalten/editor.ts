/**
 * Layout-Editor auf /gestalten/ (siehe pages/gestalten.astro): Alben wählen, Fotos aufs 12er-Raster ziehen, Größe und
 * Ausschnitt ändern, Fotokreisel anlegen, Handy-Vorschau, Rückgängig, Speichern über GitHub.
 * Rechenlogik: model.ts, GitHub: github.ts, PIN-Sperre: gate.ts.
 * Seit 16.12.2026: Gespeichertes bleibt sichtbar (Stand im Speicher und in localStorage, bis der Bau der Website neuer ist),
 * Alben ohne eigenes Layout zeigen ihre jetzige Anordnung (aus lib/auto-layout.ts), Fotos tauschen durch Darüberziehen.
 */
import {
  COLS,
  GAP_RATIO,
  bottomOf,
  clamp,
  clone,
  collides,
  firstFree,
  fitSize,
  format,
  formatPage,
  isKreisel,
  mobileRows,
  nearestFree,
  overlapping,
  sanitize,
  sanitizePage,
  startSize,
  suggest,
  type BildKachel,
  type Foto,
  type Kachel,
  type KreiselKachel,
  type PageKind,
} from './model';
import { clearToken, failText, getToken, readFile, removeFile, setToken, writeFile } from './github';

interface Album {
  folder: string;
  titel: string;
  portfolio: boolean;
  mappe: string | null;
  fotos: Foto[];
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
    return { bild: c.id, thumb: f?.thumb ?? c.thumb ?? '', gross: f?.gross ?? c.gross ?? '', ratio: c.ratio, titel: c.titel, sub: c.sub, text: c.text, cover: c.cover, focus: c.focus };
  }),
}));
/** Karte, die Seite und Layout gemeinsam haben: Abstand der Beschriftung in Zellen (Archiv 1, Film 2) */
const capCells = (a: Album | undefined) => (a?.page === 'film' ? 2 : a?.page === 'archiv' ? 1 : 0);
const MIN_ROWS = 12;

// ---------- Zustand ----------
let album: Album | undefined;
let fotos = new Map<string, Foto>();
let tiles: Kachel[] = [];
let baseline = '';
let past: Kachel[][] = [];
let future: Kachel[][] = [];
let selId: number | null = null;
let view: 'computer' | 'handy' = 'computer';
let focusMode = false;
let picked = new Set<string>();
let busy = false;
let idCounter = 1;
const nextId = () => idCounter++;
/** Alben, für die der Stand von GitHub schon geprüft wurde */
const checked = new Set<string>();
/** Zeigt das Album gerade die automatische Anordnung (noch nichts verändert/gespeichert)? */
let isAuto = false;
/** Speicherformat / Prüfung je nach Art: Album (Fotos, Kreisel) oder Seite (Karten) */
const fmt = (t: Kachel[]) => (album?.page ? formatPage(t, album.page) : format(t));
const sanitizeFor = (a: Album, raw: unknown) =>
  a.page ? sanitizePage(raw, a.page, new Set(a.fotos.map((f) => f.bild)), nextId) : sanitize(raw, new Set(a.fotos.map((f) => f.bild)), nextId);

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
let cell = 60;
let gap = 10;
let pitch = 70;
const stage = $<HTMLDivElement>('ge-stage');
const scroller = $<HTMLDivElement>('ge-scroll');

function measure() {
  const w = stage.clientWidth || 600;
  cell = w / (COLS + (COLS - 1) * GAP_RATIO);
  gap = cell * GAP_RATIO;
  pitch = cell + gap;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pitch}" height="${pitch}"><rect x=".5" y=".5" width="${cell - 1}" height="${cell - 1}" rx="2" fill="rgba(241,235,225,.035)" stroke="rgba(241,235,225,.13)"/></svg>`;
  stage.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  stage.style.backgroundSize = `${pitch}px ${pitch}px`;
  stage.style.setProperty('--cap', `${capPx()}px`);
}
const rectPx = (p: { x: number; y: number; b: number; h: number }) => ({
  left: (p.x - 1) * pitch,
  top: (p.y - 1) * pitch,
  width: p.b * cell + (p.b - 1) * gap,
  height: p.h * cell + (p.h - 1) * gap,
});
function setStageRows(rows: number) {
  stage.style.height = `${rows * pitch - gap}px`;
}
const rowsFor = (extraBottom = 0) => Math.max(MIN_ROWS, bottomOf(tiles) + 3, extraBottom + 2);

function place(el: HTMLElement, p: { x: number; y: number; b: number; h: number }) {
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
const current = () => fmt(tiles);
const dirty = () => Boolean(album) && current() !== baseline;

/** Änderung übernehmen: `before` ist der Stand vor der Änderung */
function pushHistory(before: Kachel[]) {
  past.push(before);
  if (past.length > 100) past.shift();
  future = [];
}
function change(fn: () => void) {
  const before = clone(tiles);
  fn();
  pushHistory(before);
  renderAll();
}
function undo() {
  const p = past.pop();
  if (!p || view === 'handy') return;
  future.push(clone(tiles));
  tiles = p;
  if (selId !== null && !tiles.some((t) => t.id === selId)) selId = null;
  renderAll();
}
function redo() {
  const n = future.pop();
  if (!n || view === 'handy') return;
  past.push(clone(tiles));
  tiles = n;
  if (selId !== null && !tiles.some((t) => t.id === selId)) selId = null;
  renderAll();
}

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
        m.textContent = ' · eigenes Layout';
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
  past = [];
  future = [];
  selId = null;
  const r = tilesFor(a);
  tiles = r.kacheln;
  isAuto = r.auto;
  baseline = fmt(tiles);
  say(r.warnings[0] ?? '');
  renderAll();
  void refreshFromGithub(a);
}

/** Kacheln eines Albums: sein Layout; ohne Layout (oder ohne gültige Kachel) die Anordnung, die die Website jetzt zeigt */
function tilesFor(a: Album): { kacheln: Kachel[]; warnings: string[]; auto: boolean } {
  const eff = layoutOf(a);
  let warnings: string[] = [];
  if (eff != null) {
    const r = sanitizeFor(a, eff);
    if (r.kacheln.length) return { ...r, auto: false };
    warnings = r.warnings;
  }
  if (a.auto) {
    const r = sanitizeFor(a, a.auto);
    if (r.kacheln.length) return { kacheln: r.kacheln, warnings, auto: true };
  }
  return { kacheln: [], warnings, auto: false };
}

/**
 * Mit Schlüssel: den aktuellen Stand von GitHub holen. GitHub gewinnt immer – außer es gibt ungespeicherte Änderungen.
 * Abgeschlossene Prüfungen merkt `checked` (je Album einmal je Sitzung); wurde währenddessen das Album gewechselt oder
 * etwas verändert, gilt die Prüfung nicht als erledigt und läuft beim nächsten Öffnen erneut.
 */
const retry = new Set<string>();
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
  let ghTiles: Kachel[] = [];
  if (r.value) {
    try {
      parsed = JSON.parse(r.value.text);
    } catch {
      return;
    }
    ghTiles = sanitizeFor(a, parsed).kacheln;
  }
  const ghText = ghTiles.length ? fmt(ghTiles) : '';
  if (ghText === (isAuto || !tiles.length ? '' : baseline)) return; // gleicher Stand wie angezeigt
  if (ghTiles.length) {
    tiles = ghTiles;
    isAuto = false;
    remember(a, parsed, 'github', ghSha);
  } else {
    remember(a, null, 'github', ghSha);
    const auto = tilesFor(a);
    tiles = auto.kacheln;
    isAuto = auto.auto;
  }
  baseline = fmt(tiles);
  past = [];
  future = [];
  selId = null;
  say('Neuerer Stand von GitHub geladen (auf der Website erst in wenigen Minuten sichtbar).', 'ok');
  renderAll();
}

// ---------- Anzeige: alles ----------
function renderAll() {
  renderAlbums();
  renderToolbar();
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
      link.textContent = album.page ? 'Seite auf der Website ansehen ↗' : 'Mappe auf der Website ansehen ↗';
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
  $<HTMLButtonElement>('ge-undo').disabled = !edit || !past.length;
  $<HTMLButtonElement>('ge-redo').disabled = !edit || !future.length;
  $<HTMLButtonElement>('ge-suggest').disabled = !edit;
  $<HTMLButtonElement>('ge-carousel').disabled = !edit || Boolean(album?.page);
  $<HTMLButtonElement>('ge-focus-mode').disabled = !edit;
  $<HTMLButtonElement>('ge-save').disabled = !album || busy;
  $<HTMLButtonElement>('ge-reset').disabled = !album || busy;
  const fm = $<HTMLButtonElement>('ge-focus-mode');
  fm.setAttribute('aria-pressed', String(focusMode));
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
  if (isAuto && !dirty()) {
    line('Automatische Anordnung – so sieht es gerade auf der Website aus. Sobald du etwas änderst und speicherst, wird es dein eigenes Layout.', 'is-auto');
  }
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
/** Höhe der Beschriftung in Pixeln (Archiv ≈ 1 Zelle, Film ≈ 2 Zellen) – nur Näherung der Website */
const capPx = () => (album?.page ? Math.max(capCells(album) * cell, album.page === 'film' ? 92 : 38) : 0);

// ---------- Arbeitsfläche ----------
const bad = () => overlapping(tiles);

function tileEl(t: Kachel, badSet: Set<number>): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'ge-tile';
  el.dataset.id = String(t.id);
  if (t.id === selId) el.classList.add('is-selected');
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
  const grip = document.createElement('span');
  grip.className = 'ge-grip';
  grip.title = 'Größe ändern';
  el.append(del, grip);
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
  for (const el of stage.querySelectorAll<HTMLElement>('.ge-tile')) el.classList.toggle('is-selected', el.dataset.id === String(selId));
  renderSide();
}
function select(id: number | null) {
  selId = id;
  updateSelectionClasses();
}
const selected = () => tiles.find((t) => t.id === selId);

// ---------- Handy-Vorschau ----------
function renderPhone() {
  const wrap = $('ge-phone-wrap');
  const on = Boolean(album) && view === 'handy';
  wrap.hidden = !on;
  if (!on) return;
  const phone = $('ge-phone');
  phone.textContent = '';
  const W = 360 - 24 - 12; // innere Breite (Rahmen und Innenabstand abgezogen)
  const makeImg = (file: string, big: boolean, fokus?: [number, number]) => {
    const img = new Image();
    const f = fotos.get(file);
    img.src = big ? (f?.gross ?? '') : (f?.thumb ?? '');
    img.alt = '';
    if (fokus) img.style.objectPosition = `${fokus[0]}% ${fokus[1]}%`;
    return img;
  };
  const tileDiv = (t: BildKachel | KreiselKachel) => {
    if (isKreisel(t)) {
      const s = document.createElement('div');
      s.className = 'ge-phone-strip';
      s.style.height = `${Math.min(190, 0.58 * W)}px`;
      for (const f of t.kreisel) s.append(makeImg(f, false));
      return s;
    }
    const d = document.createElement('div');
    d.className = 'ge-phone-tile';
    d.style.aspectRatio = `${t.b} / ${Math.max(1, t.h - capCells(album))}`;
    if (album?.page) {
      const img = new Image();
      img.src = tileFoto(t).src;
      img.alt = '';
      const f = fokusOf(t);
      img.style.objectPosition = `${f[0]}% ${f[1]}%`;
      d.append(img);
      const cap = document.createElement('p');
      cap.className = 'ge-phone-cap';
      cap.textContent = fotos.get(t.bild)?.titel ?? '';
      d.append(cap);
    } else d.append(makeImg(t.bild, true, t.fokus));
    return d;
  };
  for (const row of mobileRows(tiles)) {
    if (row.length === 1) phone.append(tileDiv(row[0]!));
    else {
      const r = document.createElement('div');
      r.className = 'ge-phone-row';
      for (const t of row) r.append(tileDiv(t));
      phone.append(r);
    }
  }
  if (!tiles.length) {
    const p = document.createElement('p');
    p.className = 'ge-muted';
    p.textContent = 'Noch keine Kacheln.';
    phone.append(p);
  }
}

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
    cb.title = 'Für „Vorschlag“ verwenden';
    cb.setAttribute('aria-label', `${f.bild} für Vorschlag verwenden`);
    cb.onchange = () => {
      if (cb.checked) picked.add(f.bild);
      else picked.delete(f.bild);
      d.classList.toggle('is-off', !cb.checked);
    };
    cb.onpointerdown = (e) => e.stopPropagation();
    d.append(img, cb);
    trayEl.append(d);
  }
}
$('ge-pick-all').onclick = () => {
  if (!album) return;
  picked = new Set(album.fotos.map((f) => f.bild));
  renderTray();
};
$('ge-pick-none').onclick = () => {
  picked = new Set();
  renderTray();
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
  if (!t) {
    side.append(el('h2', 'So geht’s'));
    const ul = el('ul');
    for (const s of album?.page
      ? [
          'Eine Karte aus der Leiste unten auf die Fläche ziehen (oder anklicken – dann kommt sie an den ersten freien Platz). Nicht platzierte Karten sind markiert; sie stehen auf der Website automatisch oberhalb des Layouts.',
          'Kachel anfassen und verschieben. Unten rechts am Griff die Größe ändern. Unter dem Bild steht die Beschriftung der Karte, sie gehört dazu.',
          'Tauschen: Kachel auf eine andere Kachel ziehen – beim Darüberschweben siehst du schon, wie es nach dem Tausch aussieht.',
          ...(album.page === 'archiv' ? ['Anderes Titelbild: Kachel anklicken, dann rechts ein Foto des Albums wählen.'] : []),
          'Ausschnitt ändern: Alt-Taste gedrückt halten und ziehen, oder oben „Ausschnitt verschieben“ einschalten.',
          'Entfernen: Kachel anklicken und Entf drücken. ⌘Z nimmt den letzten Schritt zurück.',
        ]
      : [
      'Ein Foto aus der Leiste unten auf die Fläche ziehen (oder anklicken – dann kommt es an den ersten freien Platz).',
      'Kachel anfassen und verschieben. Unten rechts am Griff die Größe ändern. Alles rastet auf dem Raster ein.',
      'Ausschnitt ändern: Alt-Taste gedrückt halten und ziehen, oder oben „Ausschnitt verschieben“ einschalten.',
      'Tauschen: Kachel auf eine andere Kachel ziehen – beim Darüberschweben siehst du schon, wie es nach dem Tausch aussieht. Ein Foto aus der Leiste auf eine Kachel ziehen ersetzt deren Foto; eine Kachel auf einen Fotokreisel ziehen legt das Foto in den Kreisel.',
      'Entfernen: Kachel anklicken und Entf drücken, oder das × auf der Kachel.',
      'Fotokreisel: oben „+ Fotokreisel hinzufügen“, Kachel anklicken, dann Fotos hineinziehen oder anklicken.',
      '⌘Z nimmt den letzten Schritt zurück. Pfeiltasten verschieben die gewählte Kachel (mit Umschalt: Größe).',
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
    side.append(el('h2', album?.page ? 'Karte' : 'Foto'));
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
        side.append(el('h2', 'Titelbild'));
        const grid = el('div', undefined, 'ge-pick');
        const cur = t.titelbild ?? karte?.cover;
        for (const p of own.fotos) {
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
  const dl2 = el('dl');
  dl2.append(el('dt', 'Platz'), el('dd', `Spalte ${t.x}, Zeile ${t.y}`), el('dt', 'Größe'), el('dd', `${t.b} × ${t.h}`));
  side.append(dl2);
  side.append(btn('Entfernen', () => removeTile(t.id)));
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

function removeTile(id: number) {
  change(() => {
    tiles = tiles.filter((t) => t.id !== id);
    if (selId === id) selId = null;
  });
}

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
  const col = Math.floor(px / pitch) + 1;
  const row = Math.floor(py / pitch) + 1;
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
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') finish(true);
  };
  const finish = (cancelled: boolean, e?: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('keydown', key, true);
    drag = undefined;
    onUp(e as PointerEvent, cancelled);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('keydown', key, true);
  drag = { stop: () => finish(true) };
}

stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || drag) return;
  const target = e.target as HTMLElement;
  const el = target.closest<HTMLElement>('.ge-tile');
  if (!el) {
    select(null);
    return;
  }
  const t = tiles.find((k) => k.id === Number(el.dataset.id));
  if (!t) return;
  if (target.closest('.ge-del')) return; // Klick unten
  select(t.id);
  if (target.closest('.ge-grip')) startResize(e, t, el);
  else if ((e.altKey || focusMode) && !isKreisel(t)) startFocus(e, t, el);
  else startMove(e, t, el);
  e.preventDefault();
});

stage.addEventListener('click', (e) => {
  const del = (e.target as HTMLElement).closest('.ge-del');
  if (!del) return;
  const el = del.closest<HTMLElement>('.ge-tile');
  if (el) removeTile(Number(el.dataset.id));
});

function startMove(e: PointerEvent, t: Kachel, el: HTMLElement) {
  const { px, py } = stagePoint(e);
  const r = rectPx(t);
  const gx = px - r.left;
  const gy = py - r.top;
  const startX = e.clientX;
  const startY = e.clientY;
  let moved = false;
  let target = { x: t.x, y: t.y };
  let ok = true;
  // Foto-Kachel: steht der Zeiger über einer anderen Kachel, wird getauscht (Foto-Kachel) bzw. abgelegt (Kreisel)
  const tb = isKreisel(t) ? undefined : t;
  let hover: Kachel | undefined;
  const setHover = (k: Kachel | undefined) => {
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
      const p = stagePoint(ev);
      const left = p.px - gx;
      const top = p.py - gy;
      el.classList.add('is-drag');
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      setHover(tb ? tileAt(p.px, p.py, t.id) : undefined);
      if (hover) {
        // Tausch-Vorschau: am alten Platz der gezogenen Kachel erscheint das Foto der anderen Kachel
        if (tb && !isKreisel(hover)) {
          const g = ghostEl();
          g.classList.remove('is-bad');
          place(g, t);
          ghostPhoto(g, srcOf(hover), fokusOf(hover));
        } else removeGhost();
        return;
      }
      target = { x: clamp(Math.round(left / pitch) + 1, 1, COLS - t.b + 1), y: Math.max(1, Math.round(top / pitch) + 1) };
      ok = !collides(tiles, { ...target, b: t.b, h: t.h }, t.id);
      const g = ghostEl();
      ghostPhoto(g, undefined);
      g.classList.toggle('is-bad', !ok);
      place(g, { ...target, b: t.b, h: t.h });
      setStageRows(rowsFor(target.y + t.h - 1));
    },
    (_ev, cancelled) => {
      removeGhost();
      const h = hover;
      if (h) clearMark(tileDom(h.id));
      hover = undefined;
      if (moved && !cancelled && h && tb) {
        if (isKreisel(h)) {
          if (h.kreisel.includes(tb.bild)) {
            say('Dieses Foto ist schon im Kreisel.');
            renderStage();
            return;
          }
          change(() => {
            h.kreisel.push(tb.bild);
            tiles = tiles.filter((k) => k.id !== tb.id);
            selId = h.id;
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
      if (moved && !cancelled && (target.x !== t.x || target.y !== t.y)) {
        if (ok) {
          change(() => {
            t.x = target.x;
            t.y = target.y;
          });
          return;
        }
        say('Dort liegt schon eine andere Kachel – die Kachel ist zurückgesprungen.', 'err');
      }
      renderStage();
    },
  );
}

function startResize(e: PointerEvent, t: Kachel, el: HTMLElement) {
  const r = rectPx(t);
  let target = { b: t.b, h: t.h };
  let ok = true;
  listen(
    (ev) => {
      autoScroll(ev);
      const p = stagePoint(ev);
      target = {
        b: clamp(Math.round((p.px - r.left + gap) / pitch), 1, COLS - t.x + 1),
        h: Math.max(1, Math.round((p.py - r.top + gap) / pitch)),
      };
      ok = !collides(tiles, { x: t.x, y: t.y, ...target }, t.id);
      place(el, { x: t.x, y: t.y, ...target });
      el.classList.toggle('is-bad', !ok);
      setStageRows(rowsFor(t.y + target.h - 1));
    },
    (_ev, cancelled) => {
      if (!cancelled && (target.b !== t.b || target.h !== t.h)) {
        if (ok) {
          change(() => {
            t.b = target.b;
            t.h = target.h;
          });
          return;
        }
        say('So groß geht es nicht – dort liegt schon eine andere Kachel.', 'err');
      }
      renderStage();
    },
  );
  e.preventDefault();
}

function startFocus(e: PointerEvent, t: BildKachel, el: HTMLElement) {
  const foto = fotos.get(t.bild);
  const img = el.querySelector('img');
  if (!foto || !img) return;
  const before = clone(tiles);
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
  return [b, h + capCells(album)];
}

function addPhoto(file: string, wantX?: number, wantY?: number): boolean {
  const foto = fotos.get(file);
  if (!foto) return false;
  if (album?.page && usedFiles().has(file)) {
    // Jede Karte gibt es nur einmal: die vorhandene Kachel zeigen
    const have = tiles.find((k) => !isKreisel(k) && k.bild === file);
    if (have) select(have.id);
    say('Diese Karte steht schon auf der Fläche.');
    return false;
  }
  const [b, h] = startSizeFor(foto.ratio);
  const pos = wantX === undefined || wantY === undefined ? firstFree(tiles, b, h) : nearestFree(tiles, b, h, wantX, wantY);
  const id = nextId();
  change(() => {
    tiles.push({ id, bild: file, ...pos, b, h });
    selId = id;
  });
  return true;
}
function addToKreisel(k: KreiselKachel, file: string) {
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
      if (tileOver && tk) {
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
      const x = clamp(Math.round(p.px / pitch - b / 2) + 1, 1, COLS - b + 1);
      const y0 = Math.max(1, Math.round(p.py / pitch - h / 2) + 1);
      const cursorRow = Math.floor(p.py / pitch) + 1;
      // Liegt dort schon etwas, die Kachel so weit nach unten schieben, dass der Mauszeiger noch auf ihr liegt
      let y = y0;
      let fit = fitSize(tiles, x, y, b, h);
      while (!fit && y < cursorRow) {
        y++;
        fit = fitSize(tiles, x, y, b, h);
      }
      // Passt die Startgröße dort nicht, eine kleinere nehmen (gleiches Seitenverhältnis); sonst rot
      spot = { x, y, b: fit?.b ?? b, h: fit?.h ?? h, ok: Boolean(fit) };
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
        const sel = selected();
        if (sel && isKreisel(sel)) addToKreisel(sel, file);
        else addPhoto(file);
        return;
      }
      if (dropK) {
        if (isKreisel(dropK)) addToKreisel(dropK, file);
        else if (dropK.bild !== file) {
          if (album?.page && usedFiles().has(file)) {
            say('Diese Karte steht schon auf der Fläche – zum Tauschen eine Kachel auf die andere ziehen.', 'err');
            renderStage();
            return;
          }
          change(() => {
            dropK.bild = file;
            dropK.fokus = undefined;
            dropK.titelbild = undefined;
            selId = dropK.id;
          });
        }
        return;
      }
      if (spot) {
        if (album?.page && usedFiles().has(file)) {
          say('Diese Karte steht schon auf der Fläche.', 'err');
          renderStage();
          return;
        }
        if (spot.ok) {
          const s = spot;
          const id = nextId();
          change(() => {
            tiles.push({ id, bild: file, x: s.x, y: s.y, b: s.b, h: s.h });
            selId = id;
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
$('ge-focus-mode').onclick = () => {
  focusMode = !focusMode;
  renderToolbar();
};
$('ge-carousel').onclick = () => {
  const pos = firstFree(tiles, COLS, 4);
  const id = nextId();
  change(() => {
    tiles.push({ id, kreisel: [], x: 1, y: pos.y, b: COLS, h: 4 });
    selId = id;
  });
  say('Der Fotokreisel ist ausgewählt: Fotos aus der Leiste hineinziehen oder anklicken.');
};
$('ge-suggest').onclick = async () => {
  if (!album) return;
  const items = album.fotos.filter((f) => picked.has(f.bild)).map((f) => ({ bild: f.bild, ratio: f.ratio }));
  if (!items.length) {
    say('Bitte unten mindestens ein Foto anhaken.', 'err');
    return;
  }
  if (tiles.length && !(await ask('„Vorschlag“ ersetzt das aktuelle Layout dieses Albums. Du kannst es mit „Rückgängig“ zurückholen.', 'Vorschlag einsetzen'))) return;
  change(() => {
    tiles = suggest(items).map((k) => ({ id: nextId(), ...k }));
    selId = null;
  });
  say('Vorschlag eingesetzt – jetzt von Hand verfeinern.');
};

// ---------- Tastatur ----------
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' && (e.target as HTMLInputElement).type !== 'checkbox') return;
  if (tag === 'TEXTAREA' || document.querySelector('dialog[open]')) return;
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
  const t = selected();
  if (e.key === 'Escape') {
    select(null);
    return;
  }
  if (!t) return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    removeTile(t.id);
    return;
  }
  const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const v = d[e.key];
  if (!v) return;
  e.preventDefault();
  const next = e.shiftKey
    ? { x: t.x, y: t.y, b: clamp(t.b + v[0], 1, COLS - t.x + 1), h: Math.max(1, t.h + v[1]) }
    : { x: clamp(t.x + v[0], 1, COLS - t.b + 1), y: Math.max(1, t.y + v[1]), b: t.b, h: t.h };
  if (collides(tiles, next, t.id)) {
    say('Dort ist kein Platz.');
    return;
  }
  if (next.x === t.x && next.y === t.y && next.b === t.b && next.h === t.h) return;
  change(() => Object.assign(t, next));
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
  if (view !== 'computer') setView('computer');
  if (!tiles.length) {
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
  const text = fmt(tiles);
  setBusy(true);
  say('Speichere …');
  const m0 = merk.get(a.folder);
  const r = await writeFile(a.folder, a.titel, text, token, m0 && m0.sha !== undefined && Date.now() - m0.t < FRISCH ? m0.sha : undefined);
  setBusy(false);
  if (!r.ok) {
    say(failText(r), 'err', true);
    return;
  }
  remember(a, JSON.parse(text), 'speichern', r.value.sha ?? undefined);
  checked.add(a.folder);
  if (a === album) {
    baseline = text;
    isAuto = false;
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
  if (a === album) {
    // Ohne eigenes Layout zeigt die Website wieder die automatische Anordnung – die zeigen wir auch
    const auto = tilesFor(a);
    tiles = auto.kacheln;
    isAuto = auto.auto;
    past = [];
    future = [];
    selId = null;
    baseline = fmt(tiles);
  }
  say(
    r.value === 'nichts'
      ? 'Es war kein eigenes Layout gespeichert – die Anordnung ist schon automatisch.'
      : 'Zurückgesetzt. In etwa 3–5 Minuten ordnet die Website dieses Album wieder automatisch an.',
    'ok',
    true,
  );
  renderAll();
};

// ---------- Start ----------
renderAll();
