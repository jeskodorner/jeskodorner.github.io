// Weiches, langsames Scrollen für die ganze Seite (Mausrad / Trackpad am Computer).
// Eigene Umsetzung, ähnlich Lenis: Das Rad setzt nur ein Ziel, die Seite läuft
// per exponentieller Glättung dorthin. Touch, Tastatur, Scrollbalken und Anker
// bleiben beim Browser.

const LERP = 0.075; // Anteil der Restdistanz pro Frame bei 60 fps
const K = (-Math.log(1 - LERP)) * 60; // Rate pro Sekunde, bildratenunabhängig
const STOP_DIST = 0.5; // px, darunter Schluss
const LINE_PX = 40;
const SYNC_TOLERANCE = 1.5; // px, größere Abweichung = Fremd-Scroll

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const NO_HIJACK = '.pswp, [popover], dialog[open], input, textarea, select, [data-no-smooth]';

let target = window.scrollY;
let current = window.scrollY;
let rafId = 0;
let lastTime = 0;

const maxScroll = () =>
  Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
const clamp = (v: number) => Math.min(Math.max(v, 0), maxScroll());

function canScrollInside(el: Element, dy: number): boolean {
  const cs = getComputedStyle(el);
  if (!/(auto|scroll)/.test(cs.overflowY)) return false;
  if (el.scrollHeight <= el.clientHeight) return false;
  return dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
}

function shouldLeaveToBrowser(e: WheelEvent, dy: number): boolean {
  if (reduced.matches || e.ctrlKey || e.defaultPrevented) return true;
  if (Math.abs(e.deltaX) > Math.abs(dy)) return true;
  if (maxScroll() <= 0) return true;
  const snap = getComputedStyle(document.documentElement).scrollSnapType;
  if (snap && snap !== 'none') return true;
  let el = e.target instanceof Element ? e.target : null;
  if (el && el.closest(NO_HIJACK)) return true;
  while (el && el !== document.body && el !== document.documentElement) {
    if (canScrollInside(el, dy)) return true;
    el = el.parentElement;
  }
  return false;
}

function frame(now: number) {
  const dt = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;
  const diff = target - current;
  if (Math.abs(diff) <= STOP_DIST) {
    current = target;
    window.scrollTo({ top: current, behavior: 'instant' });
    rafId = 0;
    return;
  }
  current += diff * (1 - Math.exp(-dt * K));
  window.scrollTo({ top: current, behavior: 'instant' });
  rafId = requestAnimationFrame(frame);
}

function start() {
  if (rafId) return;
  lastTime = performance.now();
  rafId = requestAnimationFrame(frame);
}

function stop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function onWheel(e: WheelEvent) {
  let dy = e.deltaY;
  if (e.deltaMode === 1) dy *= LINE_PX;
  else if (e.deltaMode === 2) dy *= window.innerHeight;
  if (shouldLeaveToBrowser(e, dy)) {
    // Ein nativ ausgelöstes Scrollen meldet sich über das scroll-Event.
    stop();
    return;
  }
  e.preventDefault();
  if (!rafId) {
    current = window.scrollY;
    target = current;
  }
  target = clamp(target + dy);
  start();
}

function onScroll() {
  // Eigene Schritte liegen nahe an `current`; alles andere ist Fremd-Scroll.
  if (Math.abs(window.scrollY - current) <= SYNC_TOLERANCE) return;
  stop();
  current = window.scrollY;
  target = current;
}

function onResize() {
  target = clamp(target);
  if (!rafId) current = window.scrollY;
}

window.addEventListener('wheel', onWheel, { passive: false });
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('resize', onResize, { passive: true });
reduced.addEventListener('change', () => {
  if (reduced.matches) {
    stop();
    current = target = window.scrollY;
  }
});
// Rückkehr aus dem Seiten-Cache / Verlauf
window.addEventListener('pageshow', () => {
  stop();
  current = target = window.scrollY;
});
