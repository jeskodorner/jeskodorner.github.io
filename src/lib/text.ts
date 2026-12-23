/** Mini-Markdown für kurze Texte: HTML wird escaped, *Wort* wird zu <em>Wort</em>. */
export function inlineMd(text = ''): string {
  const escaped = text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  return escaped.replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

const escHtml = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Links in kurzen Texten aus dem CMS (seit 15.12.2026): [Text](https://…) wie in Markdown oder <a href="https://…">Text</a>.
 *  Nur http(s)- und mailto-Adressen; alles andere bleibt Text. */
const MD_LINK = /\[([^\]\n]+)\]\(\s*((?:https?:\/\/|mailto:)[^\s)]+)\s*\)/g;
const A_LINK = /<a\s[^>]*href\s*=\s*["']((?:https?:\/\/|mailto:)[^"']+)["'][^>]*>(.*?)<\/a\s*>/gis;
const TOKEN = /\u0000(\d+)\u0000/g;

/** Text mit Links als HTML (sicher: alles andere wird escaped; *Wort* wird kursiv). Externe Links öffnen in neuem Tab. */
export function linkHtml(text = ''): string {
  const links: string[] = [];
  const keep = (url: string, label: string) => {
    const ext = /^https?:/i.test(url);
    links.push(
      `<a href="${escHtml(url)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${escHtml(label.replace(/<[^>]*>/g, '').trim())}</a>`,
    );
    return `\u0000${links.length - 1}\u0000`;
  };
  const marked = text.replace(A_LINK, (_, url, label) => keep(url, label)).replace(MD_LINK, (_, label, url) => keep(url, label));
  return escHtml(marked)
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(TOKEN, (_, i) => links[Number(i)]!);
}

/** Derselbe Text ohne Links und Auszeichnungen (für Vorschau beim Teilen, Suchmaschinen, Kurzzeilen) */
export function plainText(text = ''): string {
  return text
    .replace(A_LINK, (_, _url, label) => label.replace(/<[^>]*>/g, ''))
    .replace(MD_LINK, (_, label) => label)
    .replace(/<[^>]*>/g, '')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Titel sauber umbrechen: Ein Gedankenstrich bleibt beim Wort davor und beginnt nie eine Zeile
 * („Kunst KEL –“ / „Malerei“ statt „Kunst KEL“ / „– Malerei“).
 */
export function tidyTitle(title = ''): string {
  return (
    title
      // Eigene Zeilenumbrüche aus dem CMS (Enter im Titel) gelten nur in den großen Titeln (titleHtml); als Fließtext
      // (Seitentitel im Browser, Startseite, Vorschau beim Teilen) wird daraus ein Leerzeichen
      .replace(/\s*\n\s*/g, ' ')
      .replace(/ ([–—]) /g, '\u00A0$1 ')
      // „Anouk & Yael“, „Photoautomat x Hilda“: das Zeichen bleibt beim Wort danach, steht also nie allein am Zeilenende
      // (seit 23.11.2026). Nur nach dem Zeichen ist der Umbruch gesperrt – davor bleibt er erlaubt, sonst würde
      // „Photoautomat x Hilda x Yael“ zu einem einzigen unteilbaren Wort und ragte aus seiner Kachel.
      .replace(/ (&|x|×|\+) /g, ' $1\u00A0')
  );
}

/**
 * Titel für die große Überschrift (set:html): wie tidyTitle, aber ein Zeilenumbruch aus dem CMS (Enter im Feld
 * „Titel“ bzw. „Name der Mappe“) wird ein echter Umbruch – z. B. „Matvey“ / „Love Exercise“ (seit 06.12.2026).
 * Sonst bricht der Titel nur um, wo die Zeile wirklich zu Ende ist.
 */
export function titleHtml(title = ''): string {
  const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  return title
    .trim()
    .split(/\s*\n\s*/)
    .map((line) => esc(tidyTitle(line)))
    .join('<br />');
}

/* ---------- Unfertige Texte (seit 23.12.2026) ----------
   Die Markierung für „noch nicht geschrieben“ (PLATZ…HALTER in eckigen Klammern) erscheint nirgends auf der Website:
   Sie zählt wie ein leeres Feld. Der Ausdruck ist absichtlich geteilt geschrieben, damit das Wort nicht selbst in einem
   ausgelieferten Skript steht (scripts/check-links.mjs prüft das). */
const UNFERTIG = /\\?\[\s*PLATZ(?:HALTER)\s*\\?\]/gi;

/** Text ohne die Markierung; blieb nichts übrig: '' */
export function noPlaceholder(text: string | undefined | null = ''): string {
  const t = String(text ?? '');
  const out = t.replace(UNFERTIG, '');
  return out === t ? t : out.trim();
}

/* ---------- Links in langen Texten (rich-text im CMS) ----------
   Das CMS macht aus getipptem [Text](https://…) verstümmeltes Markdown: \[Text\]([https://…](https://…)). */

/** Markdown-Quelltext reparieren (für Kurztexte, die nicht durch den Markdown-Renderer laufen) */
export function repairMdLinks(md = ''): string {
  return md
    .replace(/\\?\[([^\[\]]*?)\\?\]\(\s*\[[^\]]*\]\(([^)\s]+)\)\s*\)/g, '[$1]($2)')
    .replace(/\\\[([^\[\]]*?)\\\]\(/g, '[$1](');
}

const LT = '(?:&lt;|&#x3C;|&#60;)';
const GT = '(?:&gt;|&#x3E;|&#62;|>)';
const QUOTE = '(?:"|\'|&quot;|&#x22;|“|”|„)';
/** getipptes <a href="…">Text</a>, das das CMS als Text gespeichert hat */
const TYPED_A = new RegExp(
  `${LT}a\\s+href=${QUOTE}(?:<a [^>]*>)?((?:https?://|mailto:)[^"'<>\\s“”]+?)(?:</a>)?${QUOTE}[^<>&]*${GT}(.*?)${LT}/a${GT}`,
  'gs',
);

/** Fertiges HTML aus Markdown: verstümmelte Links reparieren, externe Links in neuem Tab, Unfertiges entfernen */
export function richHtml(html = ''): string {
  return (
    html
      // [Text](Adresse), wobei die Adresse schon selbst ein Link geworden ist
      .replace(/\[([^\[\]]{1,200}?)\]\(\s*<a\s[^>]*?href="([^"]+)"[^>]*>(?:(?!<\/a>).)*<\/a>\s*\)/gs, '<a href="$2">$1</a>')
      .replace(/\[([^\[\]<>]{1,200}?)\]\(((?:https?:\/\/|mailto:)[^\s)<"]+)\)/g, '<a href="$2">$1</a>')
      .replace(TYPED_A, '<a href="$1">$2</a>')
      .replace(UNFERTIG, '')
      .replace(/<p>(?:\s|<br\s*\/?>)*<\/p>/g, '')
      .replace(/<a\s([^>]*?)href="(https?:\/\/[^"]+)"([^>]*)>/g, (all, before, url, after) =>
        /\starget=|^target=/.test(before + after) || /^https?:\/\/(www\.)?jeskodorner\.de(\/|$)/.test(url)
          ? all
          : `<a ${before}href="${url}"${after.replace(/\srel="[^"]*"/, '')} target="_blank" rel="noopener">`,
      )
      .trim()
  );
}

/** Kann in einer zweiten Titelzeile ein Buchstabe mit Punkten oder Akzent stehen (Ä, Ö, Ü, É …)? Dann braucht der
 *  große Titel etwas mehr Zeilenabstand (global.css, .is-tall). Das erste Wort steht immer in Zeile eins. */
export const hasHighLetters = (title = '') =>
  title
    .trim()
    .split(/[\s\-–]+/)
    .slice(1)
    .some((word) => /[\u0300-\u036f]/.test(word.normalize('NFD')));
