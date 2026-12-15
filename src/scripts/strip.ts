/**
 * Streifen zum Blättern (Portfolio: Mappen ab 6 Fotos; seit 15.12.2026 auch der Fotokreisel in eigenen Layouts,
 * components/LayoutGrid.astro). Markup und Aussehen: styles/strip.css. Jedes Element mit [data-carousel] (darin
 * [data-strip] und die Knöpfe [data-dir]) wird eingerichtet. Danach erst initAlbumLinks() aufrufen, damit auch die
 * kopierten Fotos die Großansicht öffnen.
 */
export function initStrips() {
  // Streifen: Pfeil/Taste = ein Foto weiter, das Ziel-Foto steht dann mittig (seit 12.12.2026).
  // Endlos in beide Richtungen (seit 13.12.2026, Jesko): ist der Streifen breiter als sein Fenster, stehen davor und
  // dahinter je zwei Kopien aller Fotos. Kommt der Streifen in einer Kopie zur Ruhe, springt er unsichtbar um genau eine
  // Länge zurück in die Mitte (der Inhalt ist dort derselbe). Pfeile dann immer sichtbar; vorher waren sie am Anfang bzw.
  // Ende ausgeblendet. Die Kopien sind für Screenreader und Tab-Taste unsichtbar. Passt alles ins Fenster: wie bisher.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const COPIES = 2;
  document.querySelectorAll<HTMLElement>('[data-carousel]').forEach((car) => {
    const strip = car.querySelector<HTMLElement>('[data-strip]');
    const prev = car.querySelector<HTMLButtonElement>('[data-dir="-1"]');
    const next = car.querySelector<HTMLButtonElement>('[data-dir="1"]');
    if (!strip || !prev || !next) return;
    const originals = Array.from(strip.children) as HTMLElement[];
    const shots = () => Array.from(strip.children) as HTMLElement[];
    const max = () => strip.scrollWidth - strip.clientWidth;
    let endless = false;
    // Länge eines Durchgangs (alle Fotos samt Lücken) – Abstand vom ersten Original zu seiner Kopie davor
    let firstCopy: HTMLElement | null = null;
    const period = () => (firstCopy ? originals[0]!.offsetLeft - firstCopy.offsetLeft : 0);
    const setup = () => {
      if (endless || strip.clientWidth === 0 || originals.length < 2) return;
      const last = originals[originals.length - 1]!;
      const width = last.offsetLeft + last.offsetWidth - originals[0]!.offsetLeft;
      if (width <= strip.clientWidth) return;
      const copy = () =>
        originals.map((el) => {
          const c = el.cloneNode(true) as HTMLElement;
          c.setAttribute('aria-hidden', 'true');
          c.setAttribute('tabindex', '-1');
          c.dataset.copy = '';
          return c;
        });
      for (let n = 0; n < COPIES; n++) {
        const before = copy();
        strip.prepend(...before);
        if (n === COPIES - 1) firstCopy = before[0]!;
        strip.append(...copy());
      }
      endless = true;
      // Start: erstes Foto mittig (wie beim Einrasten); links davon schaut schon das letzte hervor – es geht in beide
      // Richtungen weiter
      const f = originals[0]!;
      strip.style.scrollSnapType = 'none';
      strip.scrollLeft = Math.round(f.offsetLeft + f.offsetWidth / 2 - strip.clientWidth / 2);
      strip.style.scrollSnapType = '';
      update();
    };
    // In einer Kopie zur Ruhe gekommen: um eine Länge zurück in die Mitte
    const recentre = () => {
      if (!endless || goal !== null) return;
      const w = period();
      const f = originals[0]!;
      const base = f.offsetLeft + f.offsetWidth / 2 - strip.clientWidth / 2;
      let shift = 0;
      if (strip.scrollLeft < base - w / 2) shift = w;
      else if (strip.scrollLeft > base + w / 2) shift = -w;
      if (!shift) return;
      strip.style.scrollSnapType = 'none';
      strip.scrollLeft += shift;
      strip.style.scrollSnapType = '';
      idx = null;
    };
    const update = () => {
      if (endless) {
        prev.removeAttribute('data-off');
        next.removeAttribute('data-off');
        return;
      }
      prev.toggleAttribute('data-off', strip.scrollLeft <= 2);
      next.toggleAttribute('data-off', strip.scrollLeft >= max() - 2);
    };
    let goal: number | null = null;
    let idx: number | null = null;
    let token = 0;
    let rest = 0;
    // Foto, dessen Mitte der Mitte des Streifens am nächsten ist
    const centred = (left: number) => {
      const mid = left + strip.clientWidth / 2;
      let best = 0;
      shots().forEach((el, k, s) => {
        const d = (e: HTMLElement) => Math.abs(e.offsetLeft + e.offsetWidth / 2 - mid);
        if (d(el) < d(s[best]!)) best = k;
      });
      return best;
    };
    const go = (dir: number) => {
      const s = shots();
      const k = Math.max(0, Math.min((idx ?? centred(goal ?? strip.scrollLeft)) + dir, s.length - 1));
      const el = s[k]!;
      // Ziel-Foto mittig (ohne Endlos-Lauf am Anfang und Ende so weit es geht)
      const to = Math.max(0, Math.min(Math.round(el.offsetLeft + el.offsetWidth / 2 - strip.clientWidth / 2), max()));
      idx = k;
      goal = to;
      const mine = ++token;
      const t0 = performance.now();
      // Einrasten währenddessen aus (Chrome rastet sonst manchmal vorbei), am Ziel wieder an
      strip.style.scrollSnapType = 'none';
      if (!endless) {
        prev.toggleAttribute('data-off', to <= 2);
        next.toggleAttribute('data-off', to >= max() - 2);
      }
      strip.scrollTo({ left: to, behavior: reduced.matches ? 'instant' : 'smooth' });
      const watch = () => {
        if (mine !== token) return;
        if (Math.abs(strip.scrollLeft - to) < 1.5 || performance.now() - t0 > 2500) {
          goal = null;
          strip.style.scrollSnapType = '';
          recentre();
          update();
        } else setTimeout(watch, 50);
      };
      setTimeout(watch, 50);
    };
    car.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('button[data-dir]');
      if (b) go(Number(b.dataset.dir));
    });
    strip.addEventListener('keydown', (e) => {
      if (e.target !== strip || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else return;
      e.preventDefault();
    });
    // Wischen/Scrollen von Hand: das gemerkte Foto vergessen, beim nächsten Pfeil zählt wieder das mittlere. Kurz nach
    // dem letzten Scrollen (auch nach dem Ausrollen beim Wischen) zurück in die Mitte.
    strip.addEventListener('scroll', () => {
      if (goal !== null) return;
      idx = null;
      update();
      clearTimeout(rest);
      rest = window.setTimeout(recentre, 160);
    }, { passive: true });
    // Auch für die Handy-/Laptop-Fassung, die erst beim Drehen oder Verbreitern sichtbar wird
    new ResizeObserver(() => {
      setup();
      update();
    }).observe(strip);
    setup();
    update();
  });
}
