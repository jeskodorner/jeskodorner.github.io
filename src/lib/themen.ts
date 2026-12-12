/** Themen für den Filter im Archiv (/galerien/), seit 12.12.2026. Die Slugs stehen im Feld `themen` jedes Albums
 *  (CMS: „Themen“) und im Schema (content.config.ts); die Reihenfolge hier ist die Reihenfolge im Filter. */
export const THEMEN = [
  { slug: 'portraet-mode', label: 'Porträt & Mode' },
  { slug: 'events-buehne', label: 'Events & Bühne' },
  { slug: 'reisen-natur', label: 'Reisen & Natur' },
  { slug: 'alltag-stadt', label: 'Alltag & Stadt' },
] as const;
