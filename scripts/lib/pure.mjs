// Kleine Helfer ohne Node-Module: auch der Editor /gestalten/ nutzt sie im Browser (Hochladen).

/** "Küste im Oktober!" → "kueste-im-oktober" */
export function slugify(input) {
  return String(input)
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, '-und-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

/** Natürliche Sortierung: bild-2 vor bild-10 */
export const naturalSort = (a, b) => a.localeCompare(b, 'de', { numeric: true, sensitivity: 'base' });

/**
 * Grobe Standard-Bildbeschreibung für neue Fotos ohne eigene (seit 09.12.2026, kostenlos, ohne KI): Album, Nummer,
 * Format, Ort und Monat – z. B. „Pyrenäen 2024, Foto 3 – Querformat, Andorra, Juni 2024“. Ersetzt [PLATZHALTER]; eine
 * Bildunterschrift aus Lightroom hat immer Vorrang. Später im CMS verbessern.
 */
export function defaultAlt({ title, index, width, height, location, date }) {
  const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const parts = [];
  if (width && height) parts.push(width >= height ? (width === height ? 'quadratisch' : 'Querformat') : 'Hochformat');
  if (location) parts.push(String(location).trim());
  const d = date instanceof Date ? date : date ? new Date(String(date)) : undefined;
  if (d && !Number.isNaN(d.getTime())) parts.push(`${MONATE[d.getUTCMonth()]} ${d.getUTCFullYear()}`);
  const head = `${String(title || 'Album').replace(/\s*\n\s*/g, ' ').trim()}, Foto ${index}`;
  return parts.length ? `${head} – ${parts.join(', ')}` : head;
}

/** Ist das noch keine echte Bildbeschreibung? (leer, Platzhalter, alte Standardtexte) */
export const isPlaceholderAlt = (alt) => {
  const a = String(alt ?? '').trim();
  return a.length < 3 || /^\[PLATZHALTER\]$/i.test(a) || /^(todo|tbd|xxx)\b/i.test(a) || /^Foto aus „/.test(a);
};
