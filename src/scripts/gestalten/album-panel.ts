/**
 * Album-Einstellungen im Editor /gestalten/: die index.md wird beim Öffnen frisch von GitHub gelesen; gespeichert werden
 * nur die selbst geänderten Felder (lib/album-edit.ts), alles in einem Commit.
 */
import { editMeta, merge, pruefen, readFelder, type AlbumItem, type Felder } from '../../lib/album-edit';
import { readData } from '../../lib/album-yaml';
import { THEMEN } from '../../lib/themen';
import { connect, SaveError, type Entry } from './commit';
import { button, check, dialog, el, field } from './dom';
import { editorApi } from './editor';
import { getToken } from './github';
import type { Foto } from './model';

export type EditorAlbum = ReturnType<typeof editorApi.albums>[number];
const dir = (folder: string) => `src/content/galleries/${folder}`;
let ui: ReturnType<typeof dialog> | undefined;

export const current = (): EditorAlbum | undefined => {
  const a = editorApi.album();
  return a ? editorApi.albums().find((x) => x.folder === a.folder) : undefined;
};

const open = button('Album-Einstellungen', () => void show(), 'ge-btn ge-album-open');
open.hidden = true;
document.getElementById('ge-slot-album')!.append(open);
editorApi.onAlbum(() => (open.hidden = !current()));

/** Das offene Album frisch von GitHub lesen; ohne Schlüssel erst danach fragen und dann `again` */
export async function ladeAlbum(again: () => void): Promise<{ album: EditorAlbum; base: Felder; token: string } | undefined> {
  const album = current();
  if (!album) return;
  const token = getToken();
  if (!token) {
    editorApi.say('Dafür fehlt noch der GitHub-Schlüssel.', 'err');
    editorApi.openKey(again);
    return;
  }
  editorApi.say('Lade das Album von GitHub …');
  try {
    const text = await connect(token).read(`${dir(album.folder)}/index.md`);
    if (text === null) throw new SaveError('Dieses Album gibt es auf GitHub nicht (mehr).');
    editorApi.say('');
    return { album, base: readFelder(text), token };
  } catch (err) {
    editorApi.say((err as Error).message, 'err', true);
  }
}

async function show() {
  const got = await ladeAlbum(() => void show());
  if (got) form(got.album, got.base, got.token);
}

/** Eigene Änderungen auf den frischen Stand von GitHub übertragen, in einem Commit speichern und im Editor zeigen */
export async function speichereAlbum(token: string, album: EditorAlbum, base: Felder, mine: Felder, message: string) {
  const repo = connect(token);
  const folder = album.folder;
  const photos = new Map(album.fotos.map((f) => [f.bild, f]));
  const videos = new Map(album.videos.map((f) => [f.bild, f]));
  let result = '';
  await repo.commit(message, async (head) => {
    const theirs = await repo.read(`${dir(folder)}/index.md`, head);
    if (theirs === null) throw new SaveError('Dieses Album gibt es auf GitHub nicht mehr.');
    const m = merge(folder, base, mine, theirs);
    if (m.konflikte.length) {
      throw new SaveError(
        `Nicht gespeichert: Inzwischen wurde auch anderswo (z. B. im CMS) geändert: ${m.konflikte.join(', ')}. Bitte schließen, neu öffnen und noch einmal ändern.`,
      );
    }
    result = m.text;
    const entries: Entry[] = [{ path: `${dir(folder)}/index.md`, text: m.text }];
    if (m.removedFotos.length) {
      const have = new Set((await repo.list(`${dir(folder)}/images`, head)).map((f) => f.name));
      for (const name of m.removedFotos) if (have.has(name)) entries.push({ path: `${dir(folder)}/images/${name}`, sha: null });
      const meta = await repo.read(`${dir(folder)}/meta.json`, head);
      if (meta !== null) entries.push({ path: `${dir(folder)}/meta.json`, text: editMeta(meta, {}, m.removedFotos) });
    }
    if (m.removedVideos.length) {
      const keep = String(readData(m.text).mappeVideo ?? '');
      for (const [path, name] of [['public/videos', 'name'], ['src/assets/videos', 'poster']] as const) {
        const have = new Set((await repo.list(path, head)).map((f) => f.name));
        for (const v of m.removedVideos) {
          const file = v[name];
          if (file && v.name !== keep && have.has(file)) entries.push({ path: `${path}/${file}`, sha: null });
        }
      }
    }
    return entries;
  });
  const now = readFelder(result);
  const fotos = now.items.flatMap((i): Foto[] => {
    const f = i.typ === 'foto' ? photos.get(i.name) : undefined;
    return f ? [f] : [];
  });
  const mappeVideo = String(readData(result).mappeVideo ?? '');
  const kachel = [...new Set([mappeVideo, ...now.items.flatMap((i) => (i.typ === 'video' && i.portfolio ? [i.name] : []))])];
  const left = now.items.flatMap((i) => (i.typ === 'video' && videos.has(i.name) ? [videos.get(i.name)!] : []));
  editorApi.updateAlbum(folder, {
    titel: now.title.replace(/\s*\n\s*/g, ' ').trim(),
    portfolio: now.zeigen,
    fotos: [...fotos, ...kachel.flatMap((n) => videos.get(n) ?? album.fotos.find((f) => f.bild === n) ?? [])],
    videos: left,
  });
}

/** Ausschnitt „x;y“ (-5 … 5) ↔ Prozent */
const toPercent = (fokus: string): [number, number] | null => {
  const m = /^\s*(-?[\d.,]+)\s*[;:]\s*(-?[\d.,]+)\s*$/.exec(fokus);
  if (m) return [50 + Number(m[1]!.replace(',', '.')) * 10, 50 - Number(m[2]!.replace(',', '.')) * 10];
  const p = /^(\d+)% (\d+)%$/.exec(fokus.trim());
  return p ? [Number(p[1]), Number(p[2])] : null;
};
const fromPercent = (x: number, y: number) => `${Math.round(x - 50) / 10};${Math.round(50 - y) / 10}`;

function form(album: EditorAlbum, base: Felder, token: string) {
  ui?.node.remove();
  const d = (ui = dialog('ge-album-dialog', 'Album-Einstellungen'));
  const mine: Felder = structuredClone(base);
  const photos = new Map(album.fotos.map((f) => [f.bild, f]));
  const videos = new Map(album.videos.map((f) => [f.bild, f]));
  const thumbOf = (i: AlbumItem) => (i.typ === 'foto' ? photos.get(i.name)?.thumb : videos.get(i.name)?.thumb);
  let saving = false;

  const text = (value: string, rows: number, set: (v: string) => void, max?: number) => {
    const area = el('textarea', { value, rows });
    if (max) area.maxLength = Math.max(max, value.length);
    area.oninput = () => set(area.value);
    return area;
  };
  const count = el('small', { cls: 'ge-muted' });
  const countIt = () => (count.textContent = `${mine.description.length} von 300 Zeichen`);
  countIt();
  const date = el('input', { type: 'date', value: mine.date });
  date.onchange = () => (mine.date = date.value);

  // Titelbild mit Ausschnitt: antippen setzt die Mitte
  const coverImg = el('img', { alt: 'Titelbild', draggable: false });
  const dot = el('span', { cls: 'ge-focus-dot' });
  const coverBox = el('div', { cls: 'ge-cover' }, coverImg, dot);
  const coverName = el('small', { cls: 'ge-muted' });
  const drawCover = () => {
    const f = photos.get(mine.titelbild);
    coverBox.hidden = !f;
    if (f) coverImg.src = f.gross;
    const p = toPercent(mine.fokus);
    dot.hidden = !p;
    if (p) Object.assign(dot.style, { left: `${p[0]}%`, top: `${p[1]}%` });
    coverName.textContent = `${mine.titelbild}${p ? '' : ' · Ausschnitt: Standard'}`;
  };
  coverImg.onclick = (e) => {
    const r = coverImg.getBoundingClientRect();
    const pc = (v: number) => Math.max(0, Math.min(100, v * 100));
    mine.fokus = fromPercent(pc((e.clientX - r.left) / r.width), pc((e.clientY - r.top) / r.height));
    drawCover();
  };
  const coverReset = button('Ausschnitt: Standard', () => {
    mine.fokus = '';
    drawCover();
  });

  const list = el('ol', { cls: 'ge-items' });
  let dragged: AlbumItem | undefined;
  const move = (item: AlbumItem, to: number) => {
    const from = mine.items.indexOf(item);
    const target = Math.max(0, Math.min(mine.items.length - 1, to));
    if (from === target) return;
    mine.items.splice(from, 1);
    mine.items.splice(target, 0, item);
    drawItems();
  };
  const remove = async (item: AlbumItem) => {
    const what = item.typ === 'foto' ? 'Foto' : 'Video';
    const ok = await editorApi.ask(
      `„${item.name}“ aus dem Album entfernen? Beim Speichern verschwindet das ${what} von der Website. Die Datei bleibt aber in der Git-Historie des öffentlichen Repositorys erhalten und kann dort weiterhin gefunden werden.`,
      'Entfernen',
    );
    if (!ok) return;
    mine.items.splice(mine.items.indexOf(item), 1);
    if (item.typ === 'foto' && item.name === mine.titelbild) {
      mine.titelbild = mine.items.find((i) => i.typ === 'foto')?.name ?? '';
      mine.fokus = '';
      drawCover();
    }
    drawItems();
  };
  function drawItems() {
    list.textContent = '';
    mine.items.forEach((item, n) => {
      const thumb = thumbOf(item);
      const pic = thumb ? el('img', { src: thumb, alt: '', loading: 'lazy', draggable: true }) : el('span', { cls: 'ge-item-empty', textContent: item.typ === 'video' ? 'Video' : 'neu', draggable: true });
      const alt = el('input', { type: 'text', value: item.alt, placeholder: item.typ === 'video' ? 'Beschreibung des Videos' : 'Bildbeschreibung' });
      alt.setAttribute('aria-label', `Beschreibung von ${item.name}`);
      alt.oninput = () => (item.alt = alt.value);
      const up = button('↑', () => move(item, n - 1));
      const down = button('↓', () => move(item, n + 1));
      up.setAttribute('aria-label', 'Nach vorne');
      down.setAttribute('aria-label', 'Nach hinten');
      up.disabled = n === 0;
      down.disabled = n === mine.items.length - 1;
      const actions = el('div', { cls: 'ge-item-actions' }, up, down);
      if (item.typ === 'foto') {
        const cover = button('Titelbild', () => {
          if (mine.titelbild === item.name) return;
          mine.titelbild = item.name;
          mine.fokus = '';
          drawCover();
          drawItems();
        });
        cover.setAttribute('aria-pressed', String(mine.titelbild === item.name));
        actions.append(cover);
      } else {
        actions.append(check('im Portfolio als Videokachel', item.portfolio, (v) => (item.portfolio = v)));
      }
      actions.append(button('Entfernen', () => void remove(item), 'ge-btn ge-btn--quiet'));
      const li = el('li', {}, pic, el('div', { cls: 'ge-item-main' }, el('small', { cls: 'ge-muted', textContent: `${n + 1}. ${item.name}` }), alt, actions));
      pic.addEventListener('dragstart', () => (dragged = item));
      li.addEventListener('dragover', (e) => dragged && e.preventDefault());
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        if (dragged) move(dragged, mine.items.indexOf(item));
        dragged = undefined;
      });
      list.append(li);
    });
  }

  d.body.append(
    check('Im Portfolio anzeigen', mine.zeigen, (v) => (mine.zeigen = v)),
    field('Titel', text(mine.title, 2, (v) => (mine.title = v)), 'Die Adresse des Albums bleibt, auch wenn du den Titel änderst.'),
    field('Beschreibung', text(mine.description, 3, (v) => ((mine.description = v), countIt()), 300), count),
    field('Datum', date),
    check('Datum anzeigen', mine.datumZeigen, (v) => (mine.datumZeigen = v)),
    el(
      'fieldset',
      { cls: 'ge-fieldset' },
      el('legend', { textContent: 'Themen' }),
      ...THEMEN.map((t) =>
        check(t.label, mine.themen.includes(t.slug), (v) => {
          mine.themen = v ? [...mine.themen, t.slug] : mine.themen.filter((x) => x !== t.slug);
        }),
      ),
    ),
    el('p', {
      cls: 'ge-muted',
      textContent: `Sichtbarkeit: ${mine.visibility === 'unlisted' ? 'Privat (nur mit Link)' : 'Öffentlich'} – ändern nur im CMS, wegen der geheimen Adressen.`,
    }),
    el('h3', { textContent: 'Titelbild' }),
    el('p', { cls: 'ge-muted', textContent: 'Ins Bild tippen: Diese Stelle bleibt beim Beschneiden sichtbar.' }),
    coverBox,
    el('div', { cls: 'ge-row' }, coverName, coverReset),
    el('h3', { textContent: 'Fotos und Videos' }),
    el('p', {
      cls: 'ge-muted',
      textContent: mine.sammlung
        ? 'Sammelalbum: Die Website sortiert nach Aufnahmedatum, die Reihenfolge hier wirkt nicht.'
        : 'Reihenfolge wie im Album: mit den Pfeilen oder am Computer das Vorschaubild ziehen.',
    }),
    list,
  );
  drawCover();
  drawItems();

  const changed = () => JSON.stringify(mine) !== JSON.stringify(base);
  const close = async () => {
    if (saving) return;
    if (changed() && !(await editorApi.ask('Die Änderungen an den Einstellungen sind nicht gespeichert. Verwerfen?', 'Verwerfen'))) return;
    d.node.close();
  };
  const save = button('Speichern', () => void store(), 'ge-btn ge-btn--main');
  d.foot.append(button('Schließen', () => void close()), el('span', { cls: 'ge-top-spacer' }), save);
  d.node.addEventListener('cancel', (e) => {
    e.preventDefault();
    void close();
  });
  d.node.showModal();

  async function store() {
    if (!changed()) return d.node.close();
    const problem = pruefen(mine);
    if (problem) return d.say(problem, 'err');
    saving = save.disabled = true;
    d.say('Speichere …');
    try {
      await speichereAlbum(token, album, base, mine, `Album „${mine.title.replace(/\s+/g, ' ').trim()}“: Einstellungen (Editor)`);
    } catch (err) {
      saving = save.disabled = false;
      return d.say((err as Error).message, 'err');
    }
    d.node.close();
    editorApi.say('Gespeichert. In etwa 3–5 Minuten ist es auf der Website zu sehen.', 'ok', true);
  }
}
