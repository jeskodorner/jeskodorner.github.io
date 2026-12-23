/** Familienansicht: Beiträge mit Fotoreihen wie in den Alben, Antippen öffnet die vorhandene Lightbox. */
import { de } from '../../i18n/de';
import { DATA_DIR, decrypt, type Index, type Post } from '../../lib/familie-krypto';
import { initLightbox } from '../lightbox';
import { initJustify } from '../justify';
import { el, germanDate, lazyThumbs, sortPosts, videoMarks } from './dom';
import { attachVideos } from './video';

const f = de.familie;

export function showPosts(target: HTMLElement, key: CryptoKey, index: Index) {
  if (!index.posts.length) {
    target.replaceChildren(el('p', 'fam-msg fam-post', f.empty));
    return;
  }
  const load = async (name: string) => {
    const res = await fetch(`/${DATA_DIR}/${name}.bin`);
    if (!res.ok) throw new Error(String(res.status));
    return decrypt(key, new Uint8Array(await res.arrayBuffer()));
  };
  const thumb = lazyThumbs(load);

  const render = (post: Post) => {
    const article = el('article', 'fam-post');
    const meta = [germanDate(post.date), post.place].filter(Boolean).join(' · ');
    article.append(el('p', 'label muted', meta));
    if (post.title) article.append(el('h2', 'subhead', post.title));
    if (post.text) article.append(el('p', 'fam-text', post.text));
    if (!post.photos.length) return { article };

    // Mit Kommentaren: schlichtes Raster, jeder Kommentar direkt unter seinem Foto. Ohne: Reihen wie in den Alben.
    const commented = post.photos.some((p) => p.caption);
    const rows = post.photos.length <= 2 ? 'tiles tiles--few' : 'tiles';
    const list = el('ul', commented ? `fam-grid${post.photos.length === 1 ? ' fam-grid--one' : ''}` : rows);
    list.setAttribute('role', 'list');
    list.dataset.gallery = '';
    if (!commented) list.dataset.justify = '';
    list.dataset.count = String(post.photos.length);
    list.dataset.title = post.title || germanDate(post.date);
    list.append(
      ...post.photos.map((photo, i) => {
        const li = el('li', commented ? '' : 'tile-cell');
        li.style.setProperty('--r', (photo.w / photo.h).toFixed(4));
        const a = el('a', commented ? 'ph fam-photo' : 'ph tile'); // „ph“: daran erkennt die Lightbox die Fotos
        a.href = location.hash; // bleibt auf der Seite; ein leeres # würde den Schlüssel aus der Adresse werfen
        a.dataset.index = String(i);
        a.dataset.pswpSrc = photo.full;
        a.dataset.pswpWidth = String(photo.w);
        a.dataset.pswpHeight = String(photo.h);
        if (photo.caption) a.dataset.caption = photo.caption;
        const img = el('img');
        img.alt = photo.caption || (photo.video ? f.video(i + 1) : f.photo(i + 1));
        img.width = photo.w;
        img.height = photo.h;
        a.append(img);
        if (photo.video) {
          // in der Großansicht wird daraus ein Video (video.ts), nicht ein Bild
          a.dataset.pswpType = 'video';
          a.classList.add('fam-still');
          a.setAttribute('aria-label', [f.playVideo, photo.caption].filter(Boolean).join(': '));
          a.append(...videoMarks(photo.duration ?? 0));
        }
        li.append(a);
        if (commented && photo.caption) li.append(el('p', 'fam-caption', photo.caption));
        thumb(img, photo.thumb);
        return li;
      }),
    );
    article.append(list);
    return { article, list };
  };

  const rendered = sortPosts(index.posts).map((post) => ({ post, ...render(post) }));
  target.replaceChildren(...rendered.map((r) => r.article));
  initJustify();

  for (const { post, list } of rendered) {
    if (!list) continue;
    // Große Fotos erst in der Lightbox laden und beim Schließen wieder freigeben
    const large = new Map<string, Promise<string>>();
    const lightbox = initLightbox({
      gallery: list,
      share: false,
      captions: true,
      loadImage: (link) => {
        const name = post.photos[Number(link.dataset.index)]!.full;
        let p = large.get(name);
        if (!p) {
          p = load(name).then((data) => URL.createObjectURL(new Blob([data], { type: 'image/jpeg' })));
          p.catch(() => large.delete(name));
          large.set(name, p);
        }
        return p;
      },
    });
    if (lightbox && post.photos.some((p) => p.video)) attachVideos(lightbox, list, post, key, load);
    lightbox?.on('destroy', () => {
      for (const p of large.values()) void p.then((url) => URL.revokeObjectURL(url)).catch(() => {});
      large.clear();
    });
  }
}
