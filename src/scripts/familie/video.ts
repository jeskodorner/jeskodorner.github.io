/**
 * Videos in der Großansicht: zuerst das Standbild; geladen und entschlüsselt wird erst nach dem Antippen. Beim
 * Weiterblättern hält das Video an, beim Schließen werden Video und Speicher freigegeben.
 */
import type PhotoSwipeLightbox from 'photoswipe/lightbox';
import { de } from '../../i18n/de';
import { DATA_DIR, decrypt, type Bytes, type Post } from '../../lib/familie-krypto';
import { button, el, videoMarks } from './dom';

const f = de.familie;

interface Slide {
  box: HTMLElement;
  start: () => void;
  release: () => void;
}

/** Datei mit Prozentanzeige holen */
async function fetchBytes(name: string, signal: AbortSignal, progress: (percent: number) => void): Promise<Bytes> {
  const res = await fetch(`/${DATA_DIR}/${name}.bin`, { signal });
  if (!res.ok || !res.body) throw new Error(String(res.status));
  const total = Number(res.headers.get('content-length')) || 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = res.body.getReader();
  for (let got = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (total) progress(Math.min(99, Math.round((got / total) * 100)));
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

export function attachVideos(
  lightbox: PhotoSwipeLightbox,
  list: HTMLElement,
  post: Post,
  key: CryptoKey,
  load: (name: string) => Promise<Bytes>,
) {
  const slides = new Map<object, Slide>();
  let tapped: number | undefined;

  const build = (index: number): Slide => {
    const photo = post.photos[index]!;
    const box = el('div', 'pswp__content fam-player');
    const poster = el('img');
    poster.alt = photo.caption || f.video(index + 1);
    const play = button('', 'fam-start');
    play.setAttribute('aria-label', f.playVideo);
    play.append(...videoMarks(photo.duration ?? 0));
    const note = el('p', 'fam-note');
    note.setAttribute('role', 'status');
    box.append(poster, play, note);

    let abort: AbortController | undefined;
    let video: HTMLVideoElement | undefined;
    const urls: string[] = [];
    const url = (data: Bytes, type: string) => {
      urls.push(URL.createObjectURL(new Blob([data], { type })));
      return urls[urls.length - 1]!;
    };
    let gone = false;
    void load(photo.full).then(
      (data) => !gone && (poster.src = url(data, 'image/jpeg')),
      () => {},
    );

    const start = async () => {
      if (video) return void video.play().catch(() => {});
      if (abort) return;
      abort = new AbortController();
      const { signal } = abort;
      play.hidden = true;
      note.textContent = f.videoLoading(0);
      try {
        const sealed = await fetchBytes(photo.video!, signal, (p) => (note.textContent = f.videoLoading(p)));
        note.textContent = f.videoOpening;
        const data = await decrypt(key, sealed);
        if (signal.aborted) return;
        video = el('video');
        video.controls = true;
        video.playsInline = true;
        video.preload = 'auto';
        if (poster.src) video.poster = poster.src;
        video.src = url(data, 'video/mp4');
        video.addEventListener('error', () => (note.textContent = f.videoFailed));
        poster.replaceWith(video);
        note.textContent = '';
        // Am iPhone darf nach dem Laden nichts von selbst mit Ton starten: dann bleibt der Abspielknopf des Players
        void video.play().catch(() => {});
      } catch {
        if (signal.aborted) return;
        note.textContent = f.videoFailed;
        play.hidden = false;
        abort = undefined;
      }
    };
    play.addEventListener('click', () => void start());

    return {
      box,
      start: () => void start(),
      release: () => {
        gone = true;
        abort?.abort();
        if (video) {
          video.pause();
          video.removeAttribute('src');
          video.removeAttribute('poster');
          video.load();
        }
        for (const u of urls) URL.revokeObjectURL(u);
      },
    };
  };

  // Angetippt wird das Standbild in der Liste: dieses Video startet gleich
  list.addEventListener(
    'click',
    (e) => {
      const link = (e.target as Element).closest<HTMLElement>('a.ph');
      tapped = link?.dataset.pswpType === 'video' ? Number(link.dataset.index) : undefined;
    },
    true,
  );

  lightbox.on('contentLoad', (e) => {
    const { content } = e;
    if (content.data.type !== 'video') return;
    e.preventDefault();
    let slide = slides.get(content);
    if (!slide) slides.set(content, (slide = build(Number(content.data.element!.dataset.index))));
    content.element = slide.box as HTMLDivElement;
  });
  lightbox.on('contentActivate', ({ content }) => {
    if (content.data.type !== 'video') return;
    if (tapped === Number(content.data.element!.dataset.index)) slides.get(content)?.start();
    tapped = undefined;
  });
  lightbox.on('contentDeactivate', ({ content }) => slides.get(content)?.box.querySelector('video')?.pause());
  lightbox.on('contentDestroy', ({ content }) => {
    slides.get(content)?.release();
    slides.delete(content);
  });
  lightbox.on('destroy', () => {
    for (const s of slides.values()) s.release();
    slides.clear();
  });
  // Bedienung des Videos gehört dem Video: kein Wischen, Zoomen oder Schließen durch Antippen
  lightbox.on('pointerDown', (e) => {
    if ((e.originalEvent.target as Element).closest('.fam-player video, .fam-start')) e.preventDefault();
  });
}
