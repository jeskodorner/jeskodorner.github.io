/** Hochladen (…/neu): Fotos wählen, verkleinern, verschlüsseln, veröffentlichen; Beiträge bearbeiten und löschen. */
import { de } from '../../i18n/de';
import { encrypt, randomName, type Index, type Photo, type Post } from '../../lib/familie-krypto';
import { clearToken, getToken, setToken } from '../gestalten/github';
import { prepare, type Prepared } from './bild';
import { button, el, germanDate, lazyThumbs, sortPosts } from './dom';
import { commit, GitError, readPhoto, readState, uploadBlob } from './github';

const f = de.familie;

interface Draft extends Prepared {
  url: string;
  caption: string;
}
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
  file.accept = 'image/jpeg,image/png,image/webp';
  const choose = button(f.choose, 'btn');
  choose.addEventListener('click', () => file.click());
  const chooseStatus = status();
  const previews = el('ul', 'fam-drafts');
  const fields = postFields({ date: today(), text: '' });
  const publish = el('button', 'btn btn--solid', f.publish);
  publish.type = 'submit';
  const publishStatus = status();
  form.append(el('h2', 'subhead', f.newPost), choose, file, chooseStatus, previews, ...fields.nodes, publish, publishStatus);

  const setBusy = (on: boolean) => {
    busy = on;
    for (const b of target.querySelectorAll('button')) b.disabled = on;
  };

  const addPreview = (draft: Draft) => {
    const li = el('li', 'fam-draft');
    const img = el('img');
    img.src = draft.url;
    img.alt = f.photo(drafts.length);
    const side = el('div');
    const caption = el('input', 'fam-input');
    caption.placeholder = f.caption;
    caption.setAttribute('aria-label', f.caption);
    caption.addEventListener('input', () => (draft.caption = caption.value));
    const remove = button(f.remove);
    remove.addEventListener('click', () => {
      drafts.splice(drafts.indexOf(draft), 1);
      URL.revokeObjectURL(draft.url);
      li.remove();
    });
    side.append(caption, remove);
    li.append(img, side);
    previews.append(li);
  };

  file.addEventListener('change', async () => {
    const files = [...(file.files ?? [])];
    file.value = '';
    if (!files.length || busy) return;
    setBusy(true);
    publishStatus.textContent = '';
    const failed: string[] = [];
    // nacheinander: am Handy reicht der Speicher nicht für viele große Fotos gleichzeitig
    for (const [i, one] of files.entries()) {
      chooseStatus.textContent = f.preparing(i + 1, files.length);
      try {
        const ready = await prepare(one);
        const draft = { ...ready, url: URL.createObjectURL(ready.thumb), caption: '' };
        drafts.push(draft);
        addPreview(draft);
      } catch {
        failed.push(f.unreadable(one.name));
      }
    }
    chooseStatus.textContent = failed.join(' ');
    setBusy(false);
  });

  const seal = async (blob: Blob) => encrypt(key, new Uint8Array(await blob.arrayBuffer()));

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
    try {
      publishStatus.textContent = f.saving;
      await readState(token, key); // früh abbrechen, bevor Fotos hochgeladen werden
      const photos: Photo[] = [];
      const add: { name: string; sha: string }[] = [];
      for (const [i, draft] of drafts.entries()) {
        publishStatus.textContent = f.uploading(i + 1, drafts.length);
        const thumb = randomName();
        const full = randomName();
        add.push({ name: thumb, sha: await uploadBlob(token, await seal(draft.thumb)) });
        add.push({ name: full, sha: await uploadBlob(token, await seal(draft.full)) });
        photos.push({ thumb, full, w: draft.w, h: draft.h, caption: draft.caption.trim() || undefined });
      }
      publishStatus.textContent = f.saving;
      const post: Post = { id: draftId, ...values, photos };
      index = await commit(token, key, (current) => {
        const old = current.posts.find((p) => p.id === post.id);
        return {
          index: { v: 1, posts: [...current.posts.filter((p) => p.id !== post.id), post] },
          add,
          remove: old ? old.photos.flatMap((p) => [p.thumb, p.full]) : [],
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
      report(err, publishStatus); // Eingaben bleiben stehen
    } finally {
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
        img.alt = photo.caption || f.photo(i + 1);
        thumb(img, photo.thumb);
        return img;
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
        return { input, node: field(`${f.photo(i + 1)}: ${f.caption}`, input) };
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
            remove: old ? old.photos.flatMap((p) => [p.thumb, p.full]) : [],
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
