/** Themen für den Filter im Archiv (/galerien/), seit 12.12.2026. Die Slugs stehen im Feld `themen` jedes Albums
 *  (CMS: „Themen“) und im Schema (content.config.ts); die Reihenfolge hier ist die Reihenfolge im Filter. */
export const THEMEN = [
  { slug: 'portraits-mode', label: 'Portraits/Mode' },
  { slug: 'events-auftraege', label: 'Events/Aufträge' },
  { slug: 'reisen', label: 'Reisen' },
  { slug: 'street', label: 'Street' },
] as const;
