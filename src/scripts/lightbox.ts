/**
 * Lightbox (PhotoSwipe) für die Alben.
 * - Das Foto hat immer etwas weißen Rand, auch auf dem Handy.
 * - „Details“ (i-Symbol oder Taste I) klappt ein Feld mit Albumtitel, Nummer, Bildunterschrift und
 *   Aufnahmedaten auf: am Desktop als Spalte rechts, auf dem Handy unten. Das Foto wird dabei kleiner
 *   und rückt zur Seite bzw. nach oben – das Feld liegt nie über dem Foto.
 *   Ob die Details offen sind, merkt sich die Seite für den Besuch.
 * - „← Vorheriges Bild“ / „Nächstes Bild →“ stehen direkt über dem Foto (nicht darauf), so breit wie das Foto.
 * - Oben eine einheitliche Leiste: alle Knöpfe gleich groß, rund, gleiche Linien-Symbole; nur „Schließen“ ist gefüllt.
 * - Teilbare URL: #bild-N öffnet direkt das Foto.
 * - Handy quer (niedriger Bildschirm): Das Foto bekommt fast die ganze Höhe. Die Knöpfe stehen als schmale Spalte
 *   rechts, die Pfeile unten in den Ecken, die Zahl oben links, die Details als Spalte rechts (wie am Desktop).
 */
import PhotoSwipeLightbox from 'photoswipe/lightbox';
import type PhotoSwipe from 'photoswipe';
import 'photoswipe/style.css';
import '../styles/lightbox.css';
import { de } from '../i18n/de';

const svg = (body: string) =>
  `<svg class="pswp__icn" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON = {
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  zoom: svg(
    '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 20 20"/><path d="M8 10.5h5"/><path class="pswp__zoom-icn-bar-v" d="M10.5 8v5"/>',
  ),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.7" r=".6" fill="currentColor"/>'),
  share: svg('<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v7.5h14V12"/>'),
  download: svg('<path d="M12 3v12M7.5 10.5 12 15l4.5-4.5"/><path d="M4 20h16"/>'),
};

const HASH = /^#bild-(\d+)$/;
const KEY = 'jd-details';
/** Ab dieser Breite stehen die Details als Spalte rechts (wie in lightbox.css) */
const WIDE = 900;
/** Breite der Detail-Spalte am Desktop (wie in lightbox.css) */
const PANEL_W = 340;
/** Höhe der Leiste oben und der Zeile mit „Vorheriges/Nächstes Bild“ (wie in lightbox.css) */
const BAR_H = 64;
/** Handy quer: niedriger als das und breiter als hoch (wie die Media-Query in lightbox.css) */
const SHORT_H = 520;
/** Breite der Knopf-Spalte bzw. Pfeil-Ecke im Querformat (wie in lightbox.css) */
const SIDE_W = 60;
const isShort = (v: { x: number; y: number }) => v.y < SHORT_H && v.x >= v.y;
/** Breite der Detail-Spalte im Querformat (wie in lightbox.css: min(300px, 42vw)) */
const shortPanelW = (vx: number) => Math.min(300, vx * 0.42);

/** Abstand zwischen Foto und Bildunterschrift */
const CAPTION_GAP = 14;

const ARROW = {
  prev: '<svg class="jd-step-icn" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12H5M11 6l-6 6 6 6"/></svg>',
  next: '<svg class="jd-step-icn" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg>',
};

function imageUrl(index: number) {
  return `${location.origin}${location.pathname}#bild-${index + 1}`;
}

async function shareOrCopy(url: string, title: string): Promise<string | undefined> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url });
      return undefined;
    } catch {
      return undefined;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return de.share.copied;
  } catch {
    return de.share.copyFailed;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const e = document.createElement(tag);
  e.className = className;
  if (text) e.textContent = text;
  return e;
}

export interface LightboxOptions {
  /** Liste mit den Foto-Links (Standard: das Element mit [data-gallery]) */
  gallery?: HTMLElement | null;
  /** Teilen-Knopf und #bild-N in der Adresse (Standard: an; aus für die HQ-Alben) */
  share?: boolean;
  /** Bild selbst laden (z. B. entschlüsseln); liefert eine Bild-URL */
  loadImage?: (link: HTMLElement) => Promise<string>;
  /** Eigener Download (z. B. Original entschlüsseln) statt eines data-original-Links */
  download?: (link: HTMLElement) => Promise<void> | void;
  /** Bildunterschrift immer sichtbar unter dem Foto statt hinter dem „i“ (Familienbereich, seit 23.12.2026) */
  captions?: boolean;
  /** Überblenden statt aus dem Vorschaubild zoomen (wenn die Links unsichtbar sind, z. B. im Portfolio) */
  fade?: boolean;
}

let warmed = false;

export function initLightbox(opts: LightboxOptions = {}) {
  const galleryEl = opts.gallery ?? document.querySelector<HTMLElement>('[data-gallery]');
  if (!galleryEl) return;
  const shareable = opts.share !== false;
  const count = Number(galleryEl.dataset.count ?? 0);
  const albumTitle = galleryEl.dataset.title ?? document.title;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Gibt es überhaupt etwas zu zeigen (Bildunterschrift oder Aufnahmedaten)? Sonst kein „i“-Knopf und kein Feld –
  // nur Albumname und „Bild 1 von 9“ lohnen kein eigenes Feld (seit 23.11.2026, Jeskos Wunsch)
  const hasDetails = !opts.captions && [...galleryEl.querySelectorAll<HTMLElement>('a.ph')].some((a) => {
    if (a.dataset.caption) return true;
    try {
      return Array.isArray(JSON.parse(a.dataset.details || '[]')) && JSON.parse(a.dataset.details || '[]').length > 0;
    } catch {
      return false;
    }
  });

  // Zustand des Detail-Felds
  let open = false;
  try {
    // Am Handy startet die Großansicht immer ohne Details – das Feld nimmt dort die halbe Höhe (seit 23.11.2026)
    open = hasDetails && sessionStorage.getItem(KEY) === '1' && window.innerWidth >= 900;
  } catch {
    /* privater Modus */
  }
  let sheetH = 0; // Höhe des Felds auf dem Handy (wird gemessen)
  let lastIndex: number | undefined; // zuletzt angesehenes Foto (Fokus nach dem Schließen)
  let panel: HTMLElement | undefined;
  let infoBtn: HTMLElement | undefined;

  /** Platz für die Bildunterschrift unter dem Foto (captions): Höhe mit einem unsichtbaren Doppel messen */
  const captionHeights = new Map<string, number>();
  const captionHeight = (text: string | undefined) => {
    if (!opts.captions || !text) return 0;
    const id = `${window.innerWidth}x${window.innerHeight} ${text}`;
    let h = captionHeights.get(id);
    if (h === undefined) {
      const probe = el('div', 'pswp__jd-caption', text);
      probe.style.visibility = 'hidden';
      document.body.append(probe);
      h = probe.offsetHeight + CAPTION_GAP;
      probe.remove();
      captionHeights.set(id, h);
    }
    return h;
  };

  /** Handy mit Touch: geblättert wird nur per Wischen, ohne sichtbare Pfeile (seit 23.12.2026, Jeskos Wunsch).
      Ein schmales Fenster am Computer behält sie – mit der Maus wischt niemand. */
  const touch = window.matchMedia('(hover: none) and (pointer: coarse)');
  const swipeOnly = (viewport: { x: number; y: number }) => touch.matches && (viewport.x < 600 || isShort(viewport));

  /** Weißer Rand ums Foto; Leiste, Pfeil-Zeile und offene Details bekommen ihren eigenen Platz */
  const paddingFor = (viewport: { x: number; y: number }) => {
    if (isShort(viewport)) {
      // Querformat: oben und unten nur ein schmaler Rand, links Pfeil-Ecke, rechts Knopf-Spalte (+ Details)
      return { top: 8, bottom: 8, left: SIDE_W, right: SIDE_W + (open ? shortPanelW(viewport.x) + 8 : 0) };
    }
    // Pfeile links und rechts neben dem Foto (seit 06.12.2026; vorher in einer Zeile darüber): am Laptop und Tablet
    // bekommen sie einen eigenen Streifen, am Handy liegen sie am Rand über dem Foto
    const top = BAR_H + 12;
    const arrows = count > 1;
    if (viewport.x >= WIDE) {
      const side = arrows ? 96 : 56;
      // offene Details: rechts daneben, der Pfeil-Streifen bleibt zwischen Foto und Details
      return { top, bottom: 40, left: side, right: open ? PANEL_W + side : side };
    }
    // Handy: nur Wischen, keine Pfeile. Schmales Fenster mit Maus: Pfeile in einem eigenen Streifen unter dem Foto. Tablet: links und rechts wie am Laptop.
    if (viewport.x < 600) {
      const bar = arrows && !swipeOnly(viewport) ? 76 : 0;
      return { top, bottom: (open ? sheetH + 16 : 24) + bar, left: 16, right: 16 };
    }
    const side = arrows ? 80 : 32;
    return { top, bottom: open ? sheetH + 16 : 24, left: side, right: side };
  };

  // Großansicht schon im Leerlauf vorladen – so öffnet sie beim ersten Klick sofort, ohne Wartepause
  if (!warmed) {
    warmed = true;
    const warm = () => void import('photoswipe');
    if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 4000 });
    else setTimeout(warm, 2000);
  }

  const lightbox = new PhotoSwipeLightbox({
    gallery: galleryEl,
    children: 'a.ph',
    pswpModule: () => import('photoswipe'),
    bgOpacity: 1,
    showHideAnimationType: reduced ? 'none' : opts.fade ? 'fade' : 'zoom',
    zoomAnimationDuration: reduced ? 0 : 333,
    closeTitle: de.lightbox.close,
    zoomTitle: de.lightbox.zoom,
    closeSVG: ICON.close,
    zoomSVG: ICON.zoom,
    // Eigene Pfeile in der Zeile über dem Foto statt auf dem Foto
    arrowPrev: false,
    arrowNext: false,
    errorMsg: de.lightbox.error,
    // Keine sichtbare Nummerierung („2 / 4“) – seit 11.12.2026, Jeskos Wunsch (wie im Portfolio)
    counter: false,
    paddingFn: (viewport, itemData) => {
      const pad = paddingFor(viewport);
      return { ...pad, bottom: pad.bottom + captionHeight((itemData.element as HTMLElement | undefined)?.dataset.caption) };
    },
  });

  /** Inhalt des Detail-Felds für das aktuelle Foto */
  const render = (pswp: PhotoSwipe) => {
    if (!panel) return;
    const a = pswp.getItemData(pswp.currIndex).element as HTMLElement | undefined;
    panel.replaceChildren();
    const head = el('div', 'jd-d-head');
    head.append(el('p', 'jd-d-title', albumTitle));
    panel.append(head);
    if (!a) return;
    if (a.dataset.caption) panel.append(el('p', 'jd-d-caption', a.dataset.caption));
    let rows: [string, string][] = [];
    try {
      rows = a.dataset.details ? JSON.parse(a.dataset.details) : [];
    } catch {
      rows = [];
    }
    if (rows.length) {
      const dl = el('dl', 'jd-d-list');
      for (const [label, value] of rows) {
        const item = el('div', 'jd-d-item');
        item.append(el('dt', '', label), el('dd', '', value));
        dl.append(item);
      }
      panel.append(dl);
    }
  };

  /** Feld zeigen/verstecken und seine Höhe messen (für paddingFn) */
  const measure = (pswp: PhotoSwipe) => {
    pswp.element?.classList.toggle('jd-open', open);
    infoBtn?.setAttribute('aria-expanded', String(open));
    if (panel) panel.hidden = !open;
    const short = isShort({ x: window.innerWidth, y: window.innerHeight });
    pswp.element?.classList.toggle('jd-short', short);
    sheetH = open && panel && window.innerWidth < WIDE && !short ? panel.offsetHeight : 0;
  };
  /** … und dem Foto sofort den passenden Platz geben */
  const apply = (pswp: PhotoSwipe) => {
    measure(pswp);
    pswp.updateSize(true);
  };

  const toggle = (pswp: PhotoSwipe) => {
    open = !open;
    try {
      sessionStorage.setItem(KEY, open ? '1' : '0');
    } catch {
      /* privater Modus */
    }
    apply(pswp);
  };

  /** Hinweis unten (z. B. „Link kopiert“) */
  let toast: HTMLElement | undefined;
  let toastTimer = 0;
  const showToast = (msg: string) => {
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('is-on');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast?.classList.remove('is-on'), 2600);
  };

  lightbox.on('uiRegister', () => {
    const ui = lightbox.pswp?.ui;
    if (!ui) return;

    // „← Vorheriges Bild“ / „Nächstes Bild →“ über dem Foto – nur, wenn es mehr als ein Foto gibt (seit 12.12.2026)
    if (count > 1) ui.registerElement({
      name: 'jd-nav',
      isButton: false,
      appendTo: 'root',
      html: '',
      onInit: (row, pswp) => {
        const step = (dir: 'prev' | 'next') => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `jd-step jd-step--${dir}`;
          b.title = dir === 'prev' ? de.lightbox.prev : de.lightbox.next;
          b.innerHTML = `<span class="jd-step-circle">${ARROW[dir]}</span><span class="jd-step-label">${
            dir === 'prev' ? de.lightbox.prevLabel : de.lightbox.nextLabel
          }</span>`;
          b.addEventListener('click', () => (dir === 'prev' ? pswp.prev() : pswp.next()));
          return b;
        };
        row.append(step('prev'), step('next'));

        // Links und rechts am Rand der Fotofläche, auf halber Höhe – immer an derselben Stelle, egal wie breit oder hoch
        // das Foto ist, so kann man mit der Maus durchklicken, ohne ihr hinterherzufahren (seit 07.12.2026; vorher
        // direkt am Foto, die Pfeile wanderten bei jedem Format mit)
        const [prevBtn, nextBtn] = [...row.children] as HTMLElement[];
        const place = () => {
          const s = pswp.currSlide;
          if (!s || !s.width || !s.panAreaSize) return;
          // Am Handy unsichtbar, aber für Vorlese-Programme bedienbar (dort ist Wischen anders belegt)
          const swipe = swipeOnly(pswp.viewportSize);
          row.classList.toggle('is-swipe', swipe);
          if (swipe) {
            row.classList.remove('is-sides', 'is-hidden');
            row.removeAttribute('style');
            prevBtn?.removeAttribute('style');
            nextBtn?.removeAttribute('style');
            return;
          }
          // Handy quer: Pfeile stehen fest unten in den Ecken (CSS)
          if (isShort(pswp.viewportSize)) {
            row.removeAttribute('style');
            prevBtn?.removeAttribute('style');
            nextBtn?.removeAttribute('style');
            row.classList.remove('is-sides');
            row.classList.toggle('is-hidden', s.currZoomLevel > s.zoomLevels.initial * 1.01);
            return;
          }
          const z = s.zoomLevels.initial;
          const pad = paddingFor(pswp.viewportSize);
          const vw = pswp.viewportSize.x;
          // ohne den Platz der Bildunterschrift: So bleiben die Pfeile bei jedem Foto an derselben Stelle
          const areaH = pswp.viewportSize.y - pad.top - pad.bottom;
          const btn = prevBtn?.offsetWidth || 48;
          let prevX: number;
          let nextX: number;
          let topY: number;
          if (vw < 600) {
            // Handy: unten im Streifen unter dem Foto, links und rechts
            prevX = 16;
            nextX = vw - btn - 16;
            topY = pad.top + areaH + Math.round((76 - btn) / 2) + 4;
          } else {
            // mittig im freien Streifen links bzw. rechts der Fotofläche
            prevX = Math.max(8, Math.round((pad.left - btn) / 2));
            nextX = Math.min(vw - btn - 8, Math.round(vw - pad.right + (Math.min(pad.right, 96) - btn) / 2));
            topY = Math.round(pad.top + areaH / 2 - btn / 2);
          }
          const topPx = `${topY}px`;
          row.classList.add('is-sides');
          row.style.cssText = 'top:0;left:0;width:100%;height:0';
          if (prevBtn) {
            prevBtn.style.left = `${prevX}px`;
            prevBtn.style.top = topPx;
          }
          if (nextBtn) {
            nextBtn.style.left = `${nextX}px`;
            nextBtn.style.top = topPx;
          }
          // Beim Hineinzoomen ausblenden, die Pfeile würden sonst auf dem Foto liegen
          row.classList.toggle('is-hidden', s.currZoomLevel > z * 1.01);
        };
        pswp.on('change', place);
        pswp.on('zoomPanUpdate', place);
        pswp.on('resize', place);
      },
    });

    // Bildunterschrift direkt unter dem Foto
    if (opts.captions) ui.registerElement({
      name: 'jd-caption',
      isButton: false,
      appendTo: 'root',
      html: '',
      onInit: (box, pswp) => {
        box.setAttribute('aria-live', 'polite');
        const place = () => {
          const s = pswp.currSlide;
          const text = (s?.data.element as HTMLElement | undefined)?.dataset.caption ?? '';
          if (box.textContent !== text) {
            box.textContent = text;
            box.scrollTop = 0;
          }
          box.hidden = !text;
          if (!s || !text || !s.panAreaSize) return;
          const z = s.zoomLevels.initial;
          const photoH = Math.min(s.height * z, s.panAreaSize.y);
          box.style.top = `${Math.round(paddingFor(pswp.viewportSize).top + (s.panAreaSize.y + photoH) / 2 + CAPTION_GAP)}px`;
          // hineingezoomt läge sie auf dem Foto
          box.classList.toggle('is-hidden', s.currZoomLevel > z * 1.01);
        };
        pswp.on('change', place);
        pswp.on('zoomPanUpdate', place);
        pswp.on('resize', place);
      },
    });

    // Details ein-/ausklappen (nur wenn es welche gibt)
    if (hasDetails) ui.registerElement({
      name: 'jd-info',
      title: de.lightbox.details,
      ariaLabel: de.lightbox.details,
      order: 7,
      isButton: true,
      html: ICON.info,
      onInit: (button) => {
        infoBtn = button;
        button.setAttribute('aria-controls', 'jd-details');
        button.setAttribute('aria-expanded', String(open));
      },
      onClick: (_e, _el, pswp) => toggle(pswp),
    });

    // Das Detail-Feld selbst
    if (hasDetails) ui.registerElement({
      name: 'jd-details',
      isButton: false,
      appendTo: 'root',
      html: '',
      onInit: (box, pswp) => {
        panel = box;
        box.id = 'jd-details';
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', de.lightbox.detailsRegion);
        box.hidden = !open;
        pswp.on('change', () => {
          render(pswp);
          // Auf dem Handy kann das Feld je nach Foto höher oder niedriger sein
          if (open && window.innerWidth < WIDE && sheetH && box.offsetHeight !== sheetH) apply(pswp);
        });
      },
    });

    // Bild teilen (Web Share API oder Link kopieren)
    if (shareable) ui.registerElement({
      name: 'jd-share',
      title: de.share.imageShare,
      ariaLabel: de.share.imageShare,
      order: 8,
      isButton: true,
      html: ICON.share,
      onClick: async (_e, _el, pswp) => {
        const msg = await shareOrCopy(imageUrl(pswp.currIndex), document.title);
        if (msg) showToast(msg);
      },
    });

    // Original herunterladen: eigener Download (HQ-Album) …
    if (opts.download) {
      const download = opts.download;
      ui.registerElement({
        name: 'jd-download',
        title: de.download.original,
        ariaLabel: de.download.original,
        order: 8,
        isButton: true,
        html: ICON.download,
        onClick: async (_e, _el, pswp) => {
          const link = pswp.currSlide?.data.element;
          if (!(link instanceof HTMLElement)) return;
          showToast(de.hqAlbum.preparing);
          try {
            await download(link);
          } catch {
            showToast(de.hqAlbum.failed);
          }
        },
      });
    }
    // … oder Link auf das Original (nur wenn originalUrl gesetzt)
    else ui.registerElement({
      name: 'jd-download',
      title: de.download.original,
      ariaLabel: de.download.original,
      order: 8,
      isButton: true,
      tagName: 'a',
      html: ICON.download,
      onInit: (link, pswp) => {
        const a = link as HTMLAnchorElement;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        pswp.on('change', () => {
          const url = (pswp.currSlide?.data.element as HTMLElement | undefined)?.dataset.original;
          if (url) {
            a.href = url;
            a.hidden = false;
          } else {
            a.removeAttribute('href');
            a.hidden = true;
          }
        });
      },
    });

    // Hinweis-Zeile
    ui.registerElement({
      name: 'jd-toast',
      isButton: false,
      appendTo: 'root',
      html: '',
      onInit: (box) => {
        toast = box;
        box.setAttribute('role', 'status');
      },
    });
  });

  // Beim Öffnen: Feld füllen und messen, bevor PhotoSwipe das Foto zum ersten Mal platziert
  // (dann springt nichts während der Öffnen-Animation)
  lightbox.on('firstUpdate', () => {
    const pswp = lightbox.pswp;
    if (!pswp) return;
    lastIndex = pswp.currIndex;
    render(pswp);
    measure(pswp);
  });

  // Taste I: Details ein-/ausklappen
  lightbox.on('keydown', (e) => {
    const k = e.originalEvent;
    if (hasDetails && k.key.toLowerCase() === 'i' && !k.metaKey && !k.ctrlKey && !k.altKey && lightbox.pswp) {
      k.preventDefault();
      toggle(lightbox.pswp);
    }
  });

  // Nach Drehen/Größenänderung: Hoch-/Querformat-Anordnung umschalten und Feldhöhe neu messen
  lightbox.on('resize', () => {
    const pswp = lightbox.pswp;
    if (!pswp) return;
    const short = isShort({ x: window.innerWidth, y: window.innerHeight });
    if (short !== pswp.element?.classList.contains('jd-short')) return apply(pswp);
    if (!open || !panel) return;
    const h = window.innerWidth < WIDE && !short ? panel.offsetHeight : 0;
    if (h !== sheetH) apply(pswp);
  });

  // Bild selbst laden (HQ-Album: erst entschlüsseln, dann anzeigen)
  if (opts.loadImage) {
    const load = opts.loadImage;
    lightbox.on('contentLoadImage', (e) => {
      const { content } = e;
      const img = content.element;
      const link = content.data.element;
      if (!(img instanceof HTMLImageElement) || !(link instanceof HTMLElement)) return;
      e.preventDefault();
      content.state = 'loading';
      load(link)
        .then((src) => {
          img.onload = () => content.onLoaded();
          img.onerror = () => content.onError();
          img.alt = content.data.alt ?? '';
          img.src = src;
        })
        .catch(() => content.onError());
    });
  }

  // Teilbare URL: #bild-N
  lightbox.on('change', () => {
    const i = lightbox.pswp?.currIndex;
    lastIndex = i;
    if (i === undefined || !shareable) return;
    history.replaceState(history.state, '', `#bild-${i + 1}`);
  });
  lightbox.on('close', () => {
    if (shareable) history.replaceState(history.state, '', location.pathname + location.search);
    // Zuletzt angesehenes Foto auf der Seite zeigen (sonst zoomt die Lightbox ins Leere)
    const target = lightbox.pswp?.currSlide?.data.element;
    if (target instanceof HTMLElement) {
      const r = target.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  });
  // Tastatur: nach dem Schließen steht der Fokus auf dem zuletzt angesehenen Foto, nicht auf dem, mit dem man die
  // Großansicht geöffnet hat (seit 23.11.2026). Mappen öffnen über eigene Links (data-photo), Alben über die Kacheln.
  lightbox.on('destroy', () => {
    const i = lastIndex;
    if (i === undefined) return;
    const own = document.querySelector<HTMLElement>(`[data-open-album][data-photo="${i + 1}"]`);
    const tile = galleryEl.querySelectorAll<HTMLElement>('a.ph')[i];
    const el = own ?? (tile && tile.offsetParent !== null ? tile : undefined);
    el?.focus({ preventScroll: true });
  });

  lightbox.init();

  const openFromHash = () => {
    const m = location.hash.match(HASH);
    if (!m) return;
    const index = Number(m[1]) - 1;
    if (index >= 0 && index < count && !lightbox.pswp) {
      lightbox.loadAndOpen(index, { gallery: galleryEl });
    }
  };
  if (shareable) {
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
  }
  return lightbox;
}
