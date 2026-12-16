/** Themen für den Filter im Archiv (/galerien/), seit 12.12.2026. Die Slugs stehen im Feld `themen` jedes Albums
 *  (CMS: „Themen“) und im Schema (content.config.ts); die Reihenfolge hier ist die Reihenfolge im Filter. */
export const THEMEN = [
  { slug: 'portraet-mode', label: 'Portraits/Mode' },
  { slug: 'events-buehne', label: 'Events/Aufträge' },
  { slug: 'reisen-natur', label: 'Reisen' },
  { slug: 'alltag-stadt', label: 'Street' },
] as const;
