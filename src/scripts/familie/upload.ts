/** Hochladen (…/neu): Fotos und Videos wählen, verkleinern, verschlüsseln, veröffentlichen; Beiträge bearbeiten und löschen. */
import { de } from '../../i18n/de';
import { encrypt, photoFiles, randomName, type Index, type Photo, type Post } from '../../lib/familie-krypto';
import { isVideoFile, prepareVideo, VideoError } from '../medien/video';
import { clearToken, getToken, setToken } from '../gestalten/github';
import { prepare, type Prepared } from './bild';
import { button, el, germanDate, lazyThumbs, sortPosts, videoMarks } from './dom';
import { commit, GitError, readPhoto, readState, uploadBlob } from './github';

const f = de.familie;

interface Draft extends Prepared {
  url: string;
  caption: string;
  video?: { blob: Blob; duration: number; audio: boolean };
  /** schon hochgeladen – ein zweiter Versuch schickt große Dateien nicht noch einmal */
  sent?: { photo: Photo; add: { name: string; sha: string }[] };
}
/** Größte Datei nach dem Verschlüsseln (GitHub warnt ab 50 MB) */
const MAX_SEALED = 45_000_000;

/** Ungefähr mögliche Länge als Text */
const roughly = (s: number) => (s >= 90 ? f.minutes(Math.floor(s / 60)) : f.seconds(Math.max(1, Math.floor(s / 10) * 10)));

const videoProblem = (err: unknown, name: string) => {
  if (!(err instanceof VideoError)) return f.videoUnreadable(name);
  if (err.code === 'unsupported') return f.videoUnsupported;
  if (err.code === 'tooLong') return f.videoTooLong(name, roughly(err.maxSeconds ?? 0));
  return f.videoUnreadable(name);
};
type Fields = Pick<Post, 'date' | 'place' | 'title' | 'text'>;

const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

function field(label: string, control: HTMLInputElement | HTMLTextAreaElement) {
  const wrap = el('label', 'fam-field');
  control.className = 'fam-input';
  wrap.append(el('span', 'label', label), control);
  return wrap;
}

/** Datum, Ort, Titel, Text – für neue Beiträge und zum Bearbeiten */
function postFields(start: Fields) {
  const date = el('input');
  date.type = 'date';
  const place = el('input');
  const title = el('input');
  const text = el('textarea');
  const set = (v: Fields) => {
    date.value = v.date;
    place.value = v.place ?? '';
    title.value = v.title ?? '';
    text.value = v.text;
  };
  set(start);
  return {
    nodes: [field(f.date, date), field(f.place, place), field(f.heading, title), field(f.text, text)],
    set,
    get: (): Fields => ({
      date: date.value,
      place: place.value.trim() || undefined,
      title: title.value.trim() || undefined,
      text: text.value.trim(),
    }),
  };
}

export function showUpload(target: HTMLElement, key: CryptoKey, keyText: string) {
  let token = getToken();
  let index: Index | undefined;
  let busy = false;
  const drafts: Draft[] = [];
  // gleiche Kennung bis zum Erfolg: ein zweiter Versuch nach Verbindungsabbruch legt nichts doppelt an
  let draftId = randomName();

  const status = () => {
    const p = el('p', 'fam-status');
    p.setAttribute('role', 'status');
    return p;
  };

  // ---------- Link für die Familie ----------
  const linkRow = el('div', 'fam-section');
  const copy = button(f.copyLink, 'btn');
  const copyStatus = status();
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}${location.pathname}#${keyText}`);
      copyStatus.textContent = f.copied;
    } catch {
      copyStatus.textContent = f.copyFailed;
    }
  });
  linkRow.append(copy, copyStatus);

  // ---------- GitHub-Schlüssel ----------
  const tokenBox = el('form', 'fam-section');
  const tokenInput = el('input');
  tokenInput.type = 'password';
  tokenInput.autocomplete = 'off';
  tokenInput.spellcheck = false;
  tokenInput.placeholder = 'github_pat_…';
  const intro = el('p', 'fam-text', f.token.intro);
  const steps = el('ol', 'fam-text');
  const first = el('li');
  const anchor = el('a', '', f.token.linkLabel);
  anchor.href = `https://${f.token.linkLabel}`;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  first.append(`${f.token.open} `, anchor);
  steps.append(first, ...f.token.steps.map((s) => el('li', '', s)));
  const keep = el('button', 'btn btn--solid', f.token.keep);
  keep.type = 'submit';
  tokenBox.append(el('h2', 'subhead', f.token.title), intro, steps, field(f.token.field, tokenInput), keep);
  const forget = button(f.token.remove);
  const forgetRow = el('div', 'fam-section');
  forgetRow.append(forget);

  const showToken = () => {
    tokenBox.hidden = false;
    forgetRow.hidden = !token;
  };
  tokenBox.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!tokenInput.value.trim()) return;
    token = tokenInput.value.trim();
    setToken(token);
    tokenInput.value = '';
    tokenBox.hidden = true;
    forgetRow.hidden = false;
    publishStatus.textContent = '';
    void loadList();
  });
  forget.addEventListener('click', () => {
    clearToken();
    token = '';
    showToken();
  });

  /** Fehler als Satz anzeigen; bei ungültigem Schlüssel das Feld wieder öffnen */
  const report = (err: unknown, where: HTMLElement) => {
    where.textContent = err instanceof GitError ? err.message : f.failed;
    if (err instanceof GitError && err.kind === 'auth') showToken();
  };

  // ---------- Neuer Beitrag ----------
  const form = el('form', 'fam-section');
  form.noValidate = true;
  const file = el('input', 'visually-hidden');
  file.type = 'file';
  file.multiple = true;
  file.accept = 'image/jpeg,image/png,image/webp,video/*';
  const choose = button(f.choose, 'btn');
  choose.addEventListener('click', () => file.click());
  const chooseStatus = status();
  const previews = el('ul', 'fam-drafts');
  const fields = postFields({ date: today(), text: '' });
  const publish = el('button', 'btn btn--solid', f.publish);
  publish.type = 'submit';
  const publishStatus = status();
  // Verkleinern bzw. Hochladen eines Videos abbrechen
  const stop = button(f.cancel);
  stop.hidden = true;
  let abort: AbortController | undefined;
  stop.addEventListener('click', () => abort?.abort());
  const working = el('div', 'fam-row');
  const keepOpen = el('p', 'fam-text', f.keepOpen);
  working.append(stop, keepOpen);
  working.hidden = true;
  form.append(el('h2', 'subhead', f.newPost), choose, file, chooseStatus, previews, ...fields.nodes, publish, publishStatus, working);

  const setBusy = (on: boolean) => {
    busy = on;
    for (const b of target.querySelectorAll('button')) b.disabled = on && b !== stop;
  };
  /** Abbrechen-Knopf zeigen, direkt unter der jeweiligen Meldung */
  const cancellable = (below?: HTMLElement) => {
    abort = below ? new AbortController() : undefined;
    stop.hidden = working.hidden = !below;
    if (below) below.after(working);
    return abort?.signal;
  };

  const addPreview = (draft: Draft) => {
    const li = el('li', 'fam-draft');
    const img = el('img');
    img.src = draft.url;
    img.alt = draft.video ? f.video(drafts.length) : f.photo(drafts.length);
    const still = el('div', 'fam-still');
    still.append(img, ...(draft.video ? videoMarks(draft.video.duration) : []));
    const side = el('div');
    const caption = el('input', 'fam-input');
    caption.placeholder = draft.video ? f.videoCaption : f.caption;
    caption.setAttribute('aria-label', caption.placeholder);
    caption.addEventListener('input', () => (draft.caption = caption.value));
    const remove = button(f.remove);
    remove.addEventListener('click', () => {
      drafts.splice(drafts.indexOf(draft), 1);
      URL.revokeObjectURL(draft.url);
      li.remove();
    });
    side.append(caption, remove);
    li.append(still, side);
    previews.append(li);
  };

  file.addEventListener('change', async () => {
    const files = [...(file.files ?? [])];
    file.value = '';
    if (!files.length || busy) return;
    setBusy(true);
    publishStatus.textContent = '';
    const failed: string[] = [];
    const add = (ready: Prepared, video?: Draft['video']) => {
      const draft: Draft = { ...ready, url: URL.createObjectURL(ready.thumb), caption: '', video };
      drafts.push(draft);
      addPreview(draft);
    };
    const signal = files.some(isVideoFile) ? cancellable(chooseStatus) : undefined;
    // nacheinander: am Handy reicht der Speicher nicht für viele große Dateien gleichzeitig
    for (const [i, one] of files.entries()) {
      if (signal?.aborted) break;
      if (!isVideoFile(one)) {
        chooseStatus.textContent = f.preparing(i + 1, files.length);
        try {
          add(await prepare(one));
        } catch {
          failed.push(f.unreadable(one.name));
        }
        continue;
      }
      const progress = (done: number) => (chooseStatus.textContent = f.preparingVideo(i + 1, files.length, Math.round(done * 100)));
      progress(0);
      try {
        const made = await prepareVideo(one, { onProgress: progress, signal });
        const still = await prepare(new File([made.poster], 'standbild.jpg', { type: 'image/jpeg' }));
        add(still, { blob: made.video, duration: made.duration, audio: made.hasAudio });
        if (made.audioLost) failed.push(f.audioLost(one.name));
      } catch (err) {
        if (!signal?.aborted) failed.push(videoProblem(err, one.name));
      }
    }
    if (signal?.aborted) failed.push(f.stopped);
    cancellable();
    chooseStatus.textContent = failed.join('\n');
    setBusy(false);
  });

  const seal = async (blob: Blob) => encrypt(key, new Uint8Array(await blob.arrayBuffer()));

  /** Ein Foto bzw. Video verschlüsseln und als Blobs hochladen (noch kein Commit) */
  const send = async (draft: Draft, i: number, signal?: AbortSignal) => {
    const sent: NonNullable<Draft['sent']> = {
      photo: { thumb: randomName(), full: randomName(), w: draft.w, h: draft.h },
      add: [],
    };
    const put = async (name: string, blob: Blob, progress?: (done: number) => void) => {
      const data = await seal(blob);
      if (data.length > MAX_SEALED) throw new GitError(f.videoTooBig);
      sent.add.push({ name, sha: await uploadBlob(token, data, { onProgress: progress, signal }) });
    };
    if (draft.video) {
      const progress = (done: number) =>
        (publishStatus.textContent = f.uploadingVideo(i + 1, drafts.length, Math.round(done * 100)));
      progress(0);
      const name = randomName();
      Object.assign(sent.photo, { video: name, duration: draft.video.duration, audio: draft.video.audio });
      await put(name, draft.video.blob, progress);
    } else publishStatus.textContent = f.uploading(i + 1, drafts.length);
    await put(sent.photo.thumb, draft.thumb);
    await put(sent.photo.full, draft.full);
    return sent;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const values = fields.get();
    if (!drafts.length) return void (publishStatus.textContent = f.needPhoto);
    if (!values.date) return void (publishStatus.textContent = f.needDate);
    if (!token) {
      showToken();
      tokenBox.scrollIntoView({ block: 'start' });
      return;
    }
    setBusy(true);
    const signal = drafts.some((d) => d.video) ? cancellable(publishStatus) : undefined;
    try {
      publishStatus.textContent = f.saving;
      await readState(token, key); // früh abbrechen, bevor Fotos hochgeladen werden
      const photos: Photo[] = [];
      const add: { name: string; sha: string }[] = [];
      for (const [i, draft] of drafts.entries()) {
        draft.sent ??= await send(draft, i, signal);
        add.push(...draft.sent.add);
        photos.push({ ...draft.sent.photo, caption: draft.caption.trim() || undefined });
      }
      signal?.throwIfAborted();
      cancellable(); // der Commit selbst wird nicht mehr abgebrochen
      publishStatus.textContent = f.saving;
      const post: Post = { id: draftId, ...values, photos };
      index = await commit(token, key, (current) => {
        const old = current.posts.find((p) => p.id === post.id);
        return {
          index: { v: 1, posts: [...current.posts.filter((p) => p.id !== post.id), post] },
          add,
          // Beim zweiten Versuch stehen im alten Stand dieselben Dateien: die nicht gleich wieder löschen
          remove: old ? old.photos.flatMap(photoFiles).filter((n) => !add.some((a) => a.name === n)) : [],
        };
      });
      for (const d of drafts) URL.revokeObjectURL(d.url);
      drafts.length = 0;
      previews.replaceChildren();
      fields.set({ date: today(), text: '' });
      draftId = randomName();
      tokenBox.hidden = true;
      renderList();
      publishStatus.textContent = f.published;
    } catch (err) {
      // Nur nach Verbindungsabbruch oder Abbrechen die schon hochgeladenen Dateien wiederverwenden
      if (!signal?.aborted && !(err instanceof GitError && err.kind === 'network')) for (const d of drafts) d.sent = undefined;
      // Eingaben bleiben stehen
      if (signal?.aborted) publishStatus.textContent = f.stopped;
      else report(err, publishStatus);
    } finally {
      cancellable();
      setBusy(false);
    }
  });

  // ---------- Beiträge ----------
  const listBox = el('div', 'fam-section');
  const listStatus = status();
  const list = el('div');
  listBox.append(el('h2', 'subhead', f.posts), listStatus, list);
  const thumb = lazyThumbs((name) => readPhoto(token, key, name));

  const renderPost = (post: Post) => {
    const article = el('article', 'fam-post');
    const head = el('p', 'label muted', [germanDate(post.date), post.place].filter(Boolean).join(' · '));
    article.append(head);
    if (post.title) article.append(el('h3', 'subhead', post.title));
    if (post.text) article.append(el('p', 'fam-text', post.text));
    const thumbs = el('div', 'fam-thumbs');
    thumbs.append(
      ...post.photos.map((photo, i) => {
        const img = el('img');
        img.alt = photo.caption || (photo.video ? f.video(i + 1) : f.photo(i + 1));
        thumb(img, photo.thumb);
        if (!photo.video) return img;
        const still = el('div', 'fam-still');
        still.append(img, ...videoMarks(photo.duration ?? 0, false));
        return still;
      }),
    );
    const actions = el('div', 'fam-row');
    const edit = button(f.edit);
    const remove = button(f.delete);
    actions.append(edit, remove);
    article.append(thumbs, actions);

    edit.addEventListener('click', () => {
      const editor = el('form', 'fam-section');
      editor.noValidate = true;
      const values = postFields(post);
      const captions = post.photos.map((photo, i) => {
        const input = el('input');
        input.value = photo.caption ?? '';
        const label = photo.video ? `${f.video(i + 1)}: ${f.videoCaption}` : `${f.photo(i + 1)}: ${f.caption}`;
        return { input, node: field(label, input) };
      });
      const save = el('button', 'btn btn--solid btn--small', f.save);
      save.type = 'submit';
      const cancel = button(f.cancel);
      cancel.addEventListener('click', () => editor.replaceWith(article));
      const row = el('div', 'fam-row');
      row.append(save, cancel);
      const note = status();
      editor.append(...values.nodes, ...captions.map((c) => c.node), row, note);
      editor.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (busy) return;
        const next = values.get();
        if (!next.date) return void (note.textContent = f.needDate);
        setBusy(true);
        note.textContent = f.saving;
        const texts = new Map(post.photos.map((p, i) => [p.full, captions[i]!.input.value.trim() || undefined]));
        try {
          index = await commit(token, key, (current) => {
            if (!current.posts.some((p) => p.id === post.id)) throw new GitError(f.gone);
            return {
              index: {
                v: 1,
                posts: current.posts.map((p) =>
                  p.id === post.id ? { ...p, ...next, photos: p.photos.map((ph) => ({ ...ph, caption: texts.get(ph.full) })) } : p,
                ),
              },
              add: [],
              remove: [],
            };
          });
          renderList();
          listStatus.textContent = f.saved;
        } catch (err) {
          report(err, note);
        } finally {
          setBusy(false);
        }
      });
      article.replaceWith(editor);
    });

    remove.addEventListener('click', async () => {
      if (busy || !window.confirm(f.confirmDelete(germanDate(post.date)))) return;
      setBusy(true);
      listStatus.textContent = f.saving;
      try {
        index = await commit(token, key, (current) => {
          const old = current.posts.find((p) => p.id === post.id);
          return {
            index: { v: 1, posts: current.posts.filter((p) => p.id !== post.id) },
            add: [],
            remove: old ? old.photos.flatMap(photoFiles) : [],
          };
        });
        renderList();
        listStatus.textContent = f.deleted;
      } catch (err) {
        report(err, listStatus);
      } finally {
        setBusy(false);
      }
    });
    return article;
  };

  function renderList() {
    if (!index) return;
    list.replaceChildren(...(index.posts.length ? sortPosts(index.posts).map(renderPost) : [el('p', 'fam-text', f.empty)]));
  }

  async function loadList() {
    listStatus.textContent = f.loading;
    try {
      index = (await readState(token, key)).index;
      listStatus.textContent = '';
      renderList();
    } catch (err) {
      report(err, listStatus);
    }
  }

  tokenBox.hidden = true;
  forgetRow.hidden = !token;
  target.replaceChildren(linkRow, tokenBox, form, listBox, forgetRow);
  if (token) void loadList();
  else showToken();
}
