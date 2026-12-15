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
