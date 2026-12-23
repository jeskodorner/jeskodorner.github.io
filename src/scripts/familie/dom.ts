/** Kleine Helfer. Benutzertext kommt nur über textContent bzw. value in die Seite, nie als HTML. */
import { de } from '../../i18n/de';
import type { Post } from '../../lib/familie-krypto';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function button(label: string, className = 'btn btn--small') {
  const b = el('button', className, label);
  b.type = 'button';
  return b;
}

export const germanDate = (date: string) =>
  new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** 75 → „1:15“ */
export const clock = (seconds: number) => {
  const s = Math.max(1, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Zeichen auf einem Standbild: Abspielzeichen (nur groß) und Länge */
export function videoMarks(seconds: number, play = true) {
  const time = el('span', 'fam-time', clock(seconds));
  return play ? [el('span', 'fam-play'), time] : [time];
}

/** Vorschaubilder erst laden, wenn sie in die Nähe des Bildschirms kommen; jede Datei nur einmal */
export function lazyThumbs(load: (name: string) => Promise<Uint8Array<ArrayBuffer>>) {
  const urls = new Map<string, Promise<string>>();
  const url = (name: string) => {
    let p = urls.get(name);
    if (!p) {
      p = load(name).then((data) => URL.createObjectURL(new Blob([data], { type: 'image/jpeg' })));
      p.catch(() => urls.delete(name));
      urls.set(name, p);
    }
    return p;
  };
  const names = new WeakMap<Element, string>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        io.unobserve(entry.target);
        const img = entry.target as HTMLImageElement;
        url(names.get(img)!).then(
          (src) => (img.src = src),
          () => (img.alt = de.familie.photoFailed),
        );
      }
    },
    { rootMargin: '600px 0px' },
  );
  return (img: HTMLImageElement, name: string) => {
    names.set(img, name);
    io.observe(img);
  };
}

/** Neueste oben: nach Datum, bei gleichem Datum der später angelegte (weiter hinten im Index) zuerst */
export const sortPosts = (posts: Post[]) => [...posts].reverse().sort((a, b) => b.date.localeCompare(a.date));
