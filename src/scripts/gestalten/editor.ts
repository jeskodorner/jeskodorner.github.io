/**
 * Layout-Editor auf /gestalten/ (siehe pages/gestalten.astro): Alben wählen, Fotos aufs 12er-Raster ziehen, Größe und
 * Ausschnitt ändern, Fotokreisel anlegen, Handy-Vorschau, Rückgängig, Speichern über GitHub.
 * Rechenlogik: model.ts, GitHub: github.ts.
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
  isKreisel,
  mobileRows,
  nearestFree,
  overlapping,
  sanitize,
  startSize,
  suggest,
  type BildKachel,
  type Foto,
  type Kachel,
  type KreiselKachel,
} from './model';
import { clearToken, failText, getToken, readFile, removeFile, setToken, writeFile } from './github';

interface Album {
  folder: string;
  titel: string;
  portfolio: boolean;
  mappe: string | null;
  fotos: Foto[];
  layout: unknown;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const data = JSON.parse($('ge-data').textContent ?? '{}') as { alben: Album[] };
const alben = data.alben ?? [];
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
/** Alben mit gespeichertem Layout (gebaut oder in dieser Sitzung gespeichert) */
const hasSaved = new Map<string, boolean>(alben.map((a) => [a.folder, a.layout != null]));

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
const current = () => format(tiles);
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
      s.textContent = `${a.fotos.length} Fotos`;
      if (hasSaved.get(a.folder)) {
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
  const { kacheln, warnings } = sanitize(a.layout, new Set(fotos.keys()), nextId);
  tiles = kacheln;
  baseline = format(tiles);
  say(warnings[0] ?? '');
  renderAll();
  void refreshFromGithub(a);
}

/** Ist online schon ein neuerer Stand gespeichert als in der gebauten Seite? Dann den laden (nur mit Schlüssel). */
async function refreshFromGithub(a: Album) {
  const token = getToken();
  if (!token || checked.has(a.folder)) return;
  checked.add(a.folder);
  const r = await readFile(a.folder, token);
  if (!r.ok || !r.value || a !== album || dirty() || past.length) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(r.value.text);
  } catch {
    return;
  }
  const { kacheln } = sanitize(parsed, new Set(fotos.keys()), nextId);
  const text = format(kacheln);
  if (text === baseline) return;
  tiles = kacheln;
  baseline = text;
  hasSaved.set(a.folder, true);
  say('Neuerer Stand von GitHub geladen (noch nicht auf der Website sichtbar).', 'ok');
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
      link.textContent = 'Mappe auf der Website ansehen ↗';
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
  const edit = Boolean(album) && view === 'computer';
  $<HTMLButtonElement>('ge-undo').disabled = !edit || !past.length;
  $<HTMLButtonElement>('ge-redo').disabled = !edit || !future.length;
  $<HTMLButtonElement>('ge-suggest').disabled = !edit;
  $<HTMLButtonElement>('ge-carousel').disabled = !edit;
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
    img.src = foto?.gross ?? '';
    img.alt = '';
    img.draggable = false;
    const f = t.fokus ?? [50, 50];
    img.style.objectPosition = `${f[0]}% ${f[1]}%`;
    el.append(img);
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
    d.style.aspectRatio = `${t.b} / ${t.h}`;
    d.append(makeImg(t.bild, true, t.fokus));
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
  if (!album) return;
  const used = usedFiles();
  for (const f of album.fotos) {
    const d = document.createElement('div');
    d.className = 'ge-thumb';
    d.dataset.bild = f.bild;
    d.classList.toggle('is-used', used.has(f.bild));
    d.classList.toggle('is-off', !picked.has(f.bild));
    d.title = f.bild;
    d.style.aspectRatio = String(f.ratio);
    const img = new Image();
    img.src = f.thumb;
    img.alt = f.bild;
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
    for (const s of [
      'Ein Foto aus der Leiste unten auf die Fläche ziehen (oder anklicken – dann kommt es an den ersten freien Platz).',
      'Kachel anfassen und verschieben. Unten rechts am Griff die Größe ändern. Alles rastet auf dem Raster ein.',
      'Ausschnitt ändern: Alt-Taste gedrückt halten und ziehen, oder oben „Ausschnitt verschieben“ einschalten.',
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
    side.append(el('h2', 'Foto'));
    const img = new Image();
    img.src = fotos.get(t.bild)?.thumb ?? '';
    img.alt = '';
    img.className = 'ge-side-img';
    side.append(img);
    const f = t.fokus ?? [50, 50];
    const dl = el('dl');
    dl.append(el('dt', 'Datei'), el('dd', t.bild), el('dt', 'Ausschnitt'), el('dd', `${Math.round(f[0])} % / ${Math.round(f[1])} %`));
    side.append(dl);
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
      target = { x: clamp(Math.round(left / pitch) + 1, 1, COLS - t.b + 1), y: Math.max(1, Math.round(top / pitch) + 1) };
      ok = !collides(tiles, { ...target, b: t.b, h: t.h }, t.id);
      const g = ghostEl();
      g.classList.toggle('is-bad', !ok);
      place(g, { ...target, b: t.b, h: t.h });
      setStageRows(rowsFor(target.y + t.h - 1));
    },
    (_ev, cancelled) => {
      removeGhost();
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
  const r = rectPx(t);
  // Foto füllt die Kachel (cover): wie viel ragt über?
  const imgW = Math.max(r.width, r.height * foto.ratio);
  const imgH = Math.max(r.height, r.width / foto.ratio);
  const overX = imgW - r.width;
  const overY = imgH - r.height;
  const start = t.fokus ?? [50, 50];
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
        t.fokus = f[0] === 50 && f[1] === 50 ? undefined : f;
        pushHistory(before);
      }
      renderAll();
    },
  );
}

// ---------- Fotos aus der Leiste ----------
function addPhoto(file: string, wantX?: number, wantY?: number): boolean {
  const foto = fotos.get(file);
  if (!foto) return false;
  const [b, h] = startSize(foto.ratio);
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
  const [b, h] = startSize(foto.ratio);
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
      dropTile?.classList.remove('is-drop');
      dropTile = undefined;
      spot = undefined;
      const over = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const tileOver = over?.closest<HTMLElement>('.ge-tile');
      const tk = tileOver ? tiles.find((k) => k.id === Number(tileOver.dataset.id)) : undefined;
      if (tileOver && tk && isKreisel(tk)) {
        dropTile = tileOver;
        tileOver.classList.add('is-drop');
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
      dropTile?.classList.remove('is-drop');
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
      if (dropTile) {
        const k = tiles.find((q) => q.id === Number(dropTile!.dataset.id));
        if (k && isKreisel(k)) addToKreisel(k, file);
        return;
      }
      if (spot) {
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
  const text = format(tiles);
  setBusy(true);
  say('Speichere …');
  const r = await writeFile(a.folder, a.titel, text, token);
  setBusy(false);
  if (!r.ok) {
    say(failText(r), 'err', true);
    return;
  }
  hasSaved.set(a.folder, true);
  checked.add(a.folder);
  if (a === album) baseline = text;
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
  const r = await removeFile(a.folder, a.titel, token);
  setBusy(false);
  if (!r.ok) {
    say(failText(r), 'err', true);
    return;
  }
  hasSaved.set(a.folder, false);
  a.layout = null;
  if (a === album) {
    tiles = [];
    past = [];
    future = [];
    selId = null;
    baseline = format(tiles);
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
