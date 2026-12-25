/**
 * Fotos und Videos in ein Album hochladen oder damit ein neues Album anlegen. Alles wird im Browser verkleinert (ohne
 * Ort/GPS, nie das Original) und in EINEM Commit gespeichert: Dateien, meta.json und index.md – so muss beim Bauen nichts
 * mehr nachbearbeitet werden.
 */
import exifr from 'exifr';
import config from '../../../photos.config.json';
import { exifFields } from '../../../scripts/lib/exif-fields.mjs';
import { addToAlbum, editMeta, newAlbum, slugify, uniqueName, type NewItem } from '../../lib/album-edit';
import { itemId, readData, type Data } from '../../lib/album-yaml';
import { withCopyright } from '../../lib/jpeg-exif';
import { isDark } from '../../lib/muster';
import { THEMEN } from '../../lib/themen';
import { prepare } from '../familie/bild';
import { isVideoFile, prepareVideo, VideoError } from '../medien/video';
import { connect, SaveError, type Entry, type Repo } from './commit';
import { button, check, dialog, el, field } from './dom';
import { editorApi } from './editor';
import { getToken } from './github';
import type { Foto } from './model';

const VIDEO_MB = 40;
const GALLERIES = 'src/content/galleries';
const TITELBILD = 'titelbild.jpg';

interface Upload {
  file: File;
  video: boolean;
  url: string;
  alt: string;
  ton: boolean;
  portfolio: boolean;
  /** schon verkleinert und hochgeladen (nach einem Abbruch oder Fehler nicht noch einmal) */
  done?: Done;
}
interface Done {
  sha: string;
  w: number;
  h: number;
  preview: string;
  full?: string;
  meta?: Data;
  caption?: string;
  posterSha?: string;
  /** Farbe und Platzhalter des Standbilds, falls es Titelbild einer Videogalerie wird */
  posterMeta?: Data;
  ton?: boolean;
}

// ---------- Verkleinern ----------
/** Mittlere Farbe und winziger Platzhalter wie in scripts/optimize.mjs */
async function placeholder(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  const draw = (w: number, h: number, source: CanvasImageSource = bitmap) => {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
    return ctx;
  };
  const px = draw(32, 32).getImageData(0, 0, 32, 32).data;
  const sum = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) sum[c]! += px[i + c]!;
  const color = `#${sum.map((v) => Math.round(v / (px.length / 4)).toString(16).padStart(2, '0')).join('')}`;
  const scale = 24 / Math.max(bitmap.width, bitmap.height);
  draw(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  let lqip = canvas.toDataURL('image/webp', 0.45);
  if (!lqip.startsWith('data:image/webp')) lqip = canvas.toDataURL('image/jpeg', 0.5); // Safari kann kein WebP schreiben
  bitmap.close();
  return { color, lqip };
}

async function preparePhoto(file: File) {
  // Aufnahmedaten aus dem Original lesen (ohne GPS); das Original selbst wird nie hochgeladen
  const raw = await exifr.parse(file, { tiff: true, exif: true, gps: false, xmp: true, iptc: true, icc: false, reviveValues: true, translateValues: true }).catch(() => null);
  const info = exifFields(raw ?? {});
  const out = await prepare(file);
  const blob = new Blob([withCopyright(new Uint8Array(await out.full.arrayBuffer()), config.copyright) as BlobPart], { type: 'image/jpeg' });
  return { blob, w: out.w, h: out.h, ...(await placeholder(out.full)), info };
}

// ---------- Dialog ----------
let ui: ReturnType<typeof dialog> | undefined;

const addButton = button('Hochladen', () => show(false));
const newButton = button('Neues Album', () => show(true));
document.getElementById('ge-slot-tools')!.append(addButton, newButton);
const current = () => {
  const a = editorApi.album();
  return a ? editorApi.albums().find((x) => x.folder === a.folder) : undefined;
};
addButton.disabled = true;
editorApi.onAlbum(() => (addButton.disabled = !current()));

function show(neu: boolean) {
  const album = neu ? undefined : current();
  if (!neu && !album) return;
  ui?.node.remove();
  const d = (ui = dialog('ge-upload-dialog', neu ? 'Neues Album' : `Hochladen in „${album!.titel}“`));
  const items: Upload[] = [];
  const form = { title: '', date: new Date().toLocaleDateString('sv-SE'), themen: [] as string[], text: '', beiFilm: false };
  let abort: AbortController | undefined;
  let busy = false;

  const input = el('input', { type: 'file', multiple: true, accept: 'image/*,video/*,.heic,.mov', cls: 'ge-sr' });
  const drop = el(
    'label',
    { cls: 'ge-drop' },
    input,
    el('strong', { textContent: 'Fotos und Videos wählen' }),
    el('span', { cls: 'ge-muted', textContent: 'oder hierher ziehen' }),
  );
  const list = el('ol', { cls: 'ge-items' });
  const add = (files: FileList | null) => {
    if (busy) return;
    for (const file of files ?? []) {
      const video = isVideoFile(file);
      if (!video && !file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) {
        d.say(`„${file.name}“ ist weder Foto noch Video.`, 'err');
        continue;
      }
      if (items.some((i) => i.file.name === file.name && i.file.size === file.size && i.file.lastModified === file.lastModified)) continue;
      items.push({ file, video, url: URL.createObjectURL(file), alt: '', ton: true, portfolio: false });
    }
    input.value = '';
    draw();
  };
  input.onchange = () => add(input.files);
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add('is-over');
  };
  drop.ondragleave = () => drop.classList.remove('is-over');
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove('is-over');
    add(e.dataTransfer?.files ?? null);
  };

  function draw() {
    list.textContent = '';
    for (const item of items) {
      const preview = item.video
        ? el('video', { src: `${item.url}#t=0.1`, muted: true, preload: 'metadata', playsInline: true })
        : el('img', { src: item.url, alt: '' });
      const alt = el('input', { type: 'text', value: item.alt, placeholder: 'Beschreibung (freiwillig)' });
      alt.setAttribute('aria-label', `Beschreibung von ${item.file.name}`);
      alt.oninput = () => (item.alt = alt.value);
      const actions = el('div', { cls: 'ge-item-actions' });
      if (item.video) {
        actions.append(
          check('Mit Ton', item.ton, (v) => {
            item.ton = v;
            item.done = undefined;
          }),
          check('im Portfolio als Videokachel', item.portfolio, (v) => (item.portfolio = v)),
        );
      }
      actions.append(
        button(
          'Nicht hochladen',
          () => {
            URL.revokeObjectURL(item.url);
            items.splice(items.indexOf(item), 1);
            draw();
          },
          'ge-btn ge-btn--quiet',
        ),
      );
      list.append(el('li', {}, preview, el('div', { cls: 'ge-item-main' }, el('small', { cls: 'ge-muted', textContent: item.file.name }), alt, actions)));
    }
    send.disabled = busy || !items.length;
    send.textContent = items.length ? `${items.length} hochladen` : 'Hochladen';
  }

  if (neu) {
    const title = el('input', { type: 'text', autocomplete: 'off' });
    const address = el('small', { cls: 'ge-muted' });
    title.oninput = () => {
      form.title = title.value;
      address.textContent = slugify(title.value) ? `Adresse: /galerien/${slugify(title.value)}/` : '';
    };
    const date = el('input', { type: 'date', value: form.date });
    date.onchange = () => (form.date = date.value);
    const text = el('input', { type: 'text', autocomplete: 'off' });
    text.oninput = () => (form.text = text.value);
    d.body.append(
      el('p', { cls: 'ge-note-strong', textContent: 'Ein neues Album ist sofort öffentlich und steht im Archiv. Private Alben (nur mit Link) legst du über das CMS an.' }),
      field('Titel', title, address),
      field('Kurzer Text (freiwillig)', text),
      field('Datum', date),
      check('Videogalerie: ganz unten bei Film zeigen statt im Archiv', false, (v) => (form.beiFilm = v)),
      el(
        'fieldset',
        { cls: 'ge-fieldset' },
        el('legend', { textContent: 'Themen' }),
        ...THEMEN.map((t) => check(t.label, false, (v) => (form.themen = v ? [...form.themen, t.slug] : form.themen.filter((x) => x !== t.slug)))),
      ),
    );
  }
  d.body.append(
    drop,
    el('p', {
      cls: 'ge-muted',
      textContent: `Alles wird in diesem Browser verkleinert, ohne Aufnahmeort; die Originale werden nicht hochgeladen. Das Repository ist öffentlich. Videos höchstens ${VIDEO_MB} MB je Datei; die ganze Website darf bei GitHub höchstens 1 GB groß sein (jetzt etwa 400 MB).`,
    }),
    list,
  );

  const send = button('Hochladen', () => void start(), 'ge-btn ge-btn--main');
  const cancel = button('Schließen', () => {
    if (abort) return abort.abort();
    for (const i of items) if (!i.done) URL.revokeObjectURL(i.url);
    d.node.close();
  });
  d.foot.append(cancel, el('span', { cls: 'ge-top-spacer' }), send);
  d.node.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!busy) cancel.click();
  });
  draw();
  d.node.showModal();

  const warn = (e: BeforeUnloadEvent) => e.preventDefault();
  function setBusy(v: boolean) {
    busy = v;
    send.disabled = v || !items.length;
    cancel.textContent = v ? 'Abbrechen' : 'Schließen';
    for (const c of d.body.querySelectorAll<HTMLInputElement>('input, button')) c.disabled = v;
    if (v) window.addEventListener('beforeunload', warn);
    else window.removeEventListener('beforeunload', warn);
  }

  async function start() {
    const token = getToken();
    if (!token) {
      d.say('Dafür fehlt noch der GitHub-Schlüssel.', 'err');
      return editorApi.openKey(() => void start());
    }
    const folder = neu ? slugify(form.title) : album!.folder;
    if (neu && !folder) return d.say('Bitte einen Titel mit Buchstaben oder Zahlen angeben.', 'err');
    if (neu && !form.date) return d.say('Das Datum fehlt.', 'err');
    // Videogalerie: ohne Foto wird das Standbild des ersten Clips zum Titelbild
    if (neu && form.beiFilm && !items.some((i) => i.video)) return d.say('Eine Videogalerie braucht mindestens ein Video.', 'err');
    if (neu && !form.beiFilm && !items.some((i) => !i.video)) return d.say('Ein neues Album braucht mindestens ein Foto.', 'err');

    abort = new AbortController();
    const signal = abort.signal;
    const repo = connect(token, signal);
    setBusy(true);
    try {
      if (neu) await checkName(repo, folder, 'main');
      for (const [n, item] of items.entries()) {
        const step = (what: string) => d.say(`Datei ${n + 1} von ${items.length} (${item.file.name}): ${what}`);
        try {
          item.done ??= await upload(repo, item, step, signal);
        } catch (err) {
          if (signal.aborted || err instanceof SaveError) throw err;
          throw new SaveError(problem(item, err));
        }
        signal.throwIfAborted();
      }
      d.say('Speichere alles zusammen …');
      let names: string[] = [];
      const title = neu ? form.title.trim() : album!.titel;
      await repo.commit(
        neu ? `Neues Album „${title}“ (Editor)` : `${title}: ${items.length} Datei(en) hochgeladen (Editor)`,
        async (head) => {
          const built = await entriesFor(repo, head, folder);
          names = built.names;
          return built.entries;
        },
        // Ab jetzt lässt sich nicht mehr abbrechen
        () => (cancel.disabled = true),
      );
      finish(folder, title, names);
    } catch (err) {
      abort = undefined;
      setBusy(false);
      cancel.disabled = false;
      if (signal.aborted) return d.say('Abgebrochen. Es wurde nichts am Album geändert.');
      d.say((err as Error).message, 'err');
    }
  }

  function problem(item: Upload, err: unknown) {
    if (err instanceof VideoError) {
      if (err.code === 'tooLong') return `„${item.file.name}“ ist zu lang: Unter ${VIDEO_MB} MB passen etwa ${Math.floor(err.maxSeconds ?? 0)} Sekunden. Bitte kürzen.`;
      if (err.code === 'unsupported') return 'Dieser Browser kann keine Videos umwandeln. Bitte Chrome, Edge oder ein aktuelles Safari nehmen.';
      return `„${item.file.name}“ lässt sich nicht lesen.`;
    }
    return `„${item.file.name}“ lässt sich nicht verarbeiten (HEIC geht nur in Safari; sonst bitte als JPEG exportieren).`;
  }

  async function upload(repo: Repo, item: Upload, step: (what: string) => void, signal: AbortSignal): Promise<Done> {
    if (item.video) {
      step('Video verkleinern …');
      const v = await prepareVideo(item.file, { maxMB: VIDEO_MB, audio: item.ton, signal, onProgress: (p) => step(`Video verkleinern … ${Math.round(p * 100)} %`) });
      if (v.audioLost && !(await editorApi.ask(`Bei „${item.file.name}“ ließ sich der Ton nicht übernehmen. Ohne Ton hochladen?`, 'Ohne Ton'))) {
        throw new SaveError(`„${item.file.name}“ nicht hochgeladen: Der Ton ließ sich nicht übernehmen.`);
      }
      step('hochladen …');
      return { sha: await repo.blob(v.video), posterSha: await repo.blob(v.poster), posterMeta: { width: v.w, height: v.h, ...(await placeholder(v.poster)) }, w: v.w, h: v.h, ton: v.hasAudio, preview: URL.createObjectURL(v.poster), full: URL.createObjectURL(v.video) };
    }
    step('verkleinern …');
    const p = await preparePhoto(item.file);
    signal.throwIfAborted();
    step('hochladen …');
    item.alt ||= p.info.alt ?? '';
    return {
      sha: await repo.blob(p.blob),
      w: p.w,
      h: p.h,
      preview: URL.createObjectURL(p.blob),
      caption: p.info.caption,
      meta: { source: item.file.name, width: p.w, height: p.h, color: p.color, lqip: p.lqip, exif: p.info.exif },
    };
  }

  async function checkName(repo: Repo, folder: string, head: string) {
    const folders = await repo.list(GALLERIES, head);
    const old = await repo.read('src/content/alte-adressen.json', head);
    const taken = new Set([...folders.map((f) => f.name), ...editorApi.albums().map((a) => a.slug)]);
    // auch frühere Adressen: sie leiten weiter
    for (const e of Object.values(old ? (JSON.parse(old) as Record<string, { slug?: string; frueher?: { slug?: string }[] }>) : {})) {
      for (const x of [e, ...(e.frueher ?? [])]) if (x.slug) taken.add(x.slug);
    }
    if (taken.has(folder)) throw new SaveError(`Die Adresse „${folder}“ ist schon vergeben. Bitte einen anderen Titel wählen.`);
  }

  /** Videogalerie ohne Foto: der erste Clip, dessen Standbild Titelbild wird */
  const standbild = () => (neu && form.beiFilm && !items.some((i) => !i.video) ? items[0]?.done : undefined);

  /** Dateinamen vergeben und alle Änderungen auf dem Stand `head` zusammenstellen */
  async function entriesFor(repo: Repo, head: string, folder: string) {
    const dir = `${GALLERIES}/${folder}`;
    let text: string | null = null;
    const taken = new Set<string>();
    let metaText: string | null = null;
    if (neu) await checkName(repo, folder, head);
    else {
      text = await repo.read(`${dir}/index.md`, head);
      if (text === null) throw new SaveError('Dieses Album gibt es auf GitHub nicht mehr.');
      metaText = await repo.read(`${dir}/meta.json`, head);
      for (const f of await repo.list(`${dir}/images`, head)) taken.add(f.name.toLowerCase());
      for (const i of (readData(text).images ?? []) as unknown[]) taken.add(itemId('images', i).toLowerCase());
      for (const name of Object.keys(metaText ? ((JSON.parse(metaText) as { images?: Data }).images ?? {}) : {})) taken.add(name.toLowerCase());
    }
    // Video und Standbild heißen gleich und liegen für alle Alben in denselben zwei Ordnern
    const videoTaken = new Set<string>();
    if (items.some((i) => i.video)) {
      for (const path of ['public/videos', 'src/assets/videos']) {
        for (const f of await repo.list(path, head)) videoTaken.add(`${f.name.toLowerCase().replace(/\.[^.]*$/, '')}.mp4`);
      }
    }
    const entries: Entry[] = [];
    const added: NewItem[] = [];
    const meta: Record<string, Data> = {};
    const names: string[] = [];
    const clip = standbild();
    if (clip) {
      entries.push({ path: `${dir}/images/${TITELBILD}`, sha: clip.posterSha! });
      meta[TITELBILD] = clip.posterMeta!;
      added.push({ typ: 'foto', name: TITELBILD, alt: '', w: clip.w, h: clip.h });
    }
    for (const item of items) {
      const done = item.done!;
      if (item.video) {
        const name = uniqueName(`${folder}-${item.file.name}`, 'mp4', videoTaken);
        const poster = name.replace(/mp4$/, 'jpg');
        entries.push({ path: `public/videos/${name}`, sha: done.sha }, { path: `src/assets/videos/${poster}`, sha: done.posterSha! });
        added.push({ typ: 'video', name, poster, alt: item.alt, ton: done.ton!, portfolio: item.portfolio });
        names.push(name);
      } else {
        const name = uniqueName(item.file.name, 'jpg', taken);
        entries.push({ path: `${dir}/images/${name}`, sha: done.sha });
        meta[name] = done.meta!;
        added.push({ typ: 'foto', name, alt: item.alt, caption: done.caption, w: done.w, h: done.h });
        names.push(name);
      }
    }
    entries.push({ path: `${dir}/index.md`, text: text === null ? newAlbum(folder, { ...form, title: form.title.trim() }, added) : addToAlbum(folder, text, added) });
    if (Object.keys(meta).length) entries.push({ path: `${dir}/meta.json`, text: editMeta(metaText, meta) });
    return { entries, names };
  }

  function finish(folder: string, title: string, names: string[]) {
    const fotos: Foto[] = [];
    const videos: Foto[] = [];
    const clip = standbild();
    if (clip) fotos.push({ bild: TITELBILD, thumb: clip.preview, gross: clip.preview, ratio: Math.round((clip.w / clip.h) * 1000) / 1000 });
    items.forEach((item, n) => {
      const done = item.done!;
      const ratio = Math.round((done.w / done.h) * 1000) / 1000;
      const bild = names[n]!;
      if (item.video) videos.push({ bild, video: done.full!, thumb: done.preview, gross: done.preview, ratio });
      else fotos.push({ bild, thumb: done.preview, gross: done.preview, ratio, ...(isDark(done.meta!.color as string) ? { dunkel: true } : {}) });
      URL.revokeObjectURL(item.url);
    });
    const kacheln = videos.filter((v) => items[names.indexOf(v.bild)]!.portfolio);
    if (neu) editorApi.addAlbum({ folder, titel: title, fotos: [...fotos, ...kacheln], videos });
    else {
      for (const v of videos) editorApi.addVideo(folder, v);
      for (const f of [...fotos, ...kacheln]) editorApi.addFoto(folder, f);
    }
    setBusy(false);
    d.node.close();
    editorApi.say(`Hochgeladen${neu ? ' und Album angelegt' : ''}. In etwa 3–5 Minuten ist es auf der Website zu sehen.`, 'ok', true);
  }
}
