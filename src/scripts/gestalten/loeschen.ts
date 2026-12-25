/**
 * „Fotos löschen“ im Editor /gestalten/: alle Fotos des Albums als Raster, antippen markiert, alle markierten werden in
 * einem Commit aus dem Album und aus dem Bilderordner gelöscht (gleicher Weg wie die Album-Einstellungen).
 */
import { ohneFotos, type Felder } from '../../lib/album-edit';
import { current, ladeAlbum, speichereAlbum, type EditorAlbum } from './album-panel';
import { button, dialog, el } from './dom';
import { editorApi } from './editor';

let ui: ReturnType<typeof dialog> | undefined;

const open = button('Fotos löschen', () => void show(), 'ge-btn ge-album-open');
open.hidden = true;
document.getElementById('ge-slot-album')!.append(open);
editorApi.onAlbum(() => (open.hidden = !current()));
document.addEventListener('ge-loeschen', (e) => void show((e as CustomEvent<string>).detail));

async function show(marked?: string) {
  const got = await ladeAlbum(() => void show(marked));
  if (got) auswahl(got.album, got.base, got.token, marked);
}

const fotosText = (n: number) => `${n} ${n === 1 ? 'Foto' : 'Fotos'}`;

function auswahl(album: EditorAlbum, base: Felder, token: string, marked?: string) {
  ui?.node.remove();
  const d = (ui = dialog('ge-loeschen-dialog', `Fotos löschen: ${album.titel}`));
  const thumbs = new Map(album.fotos.map((f) => [f.bild, f]));
  const names = base.items.flatMap((i) => (i.typ === 'foto' ? [i.name] : []));
  const weg = new Set(marked && names.includes(marked) ? [marked] : []);
  let saving = false;

  const grid = el('div', { cls: 'ge-weg' });
  const tiles = names.map((name, n) => {
    const foto = thumbs.get(name);
    const b = button('', () => {
      if (saving) return;
      if (!weg.delete(name)) weg.add(name);
      draw();
    }, 'ge-weg-item');
    b.title = name;
    b.setAttribute('aria-label', `Foto ${n + 1}, ${name}`);
    b.append(foto ? el('img', { src: foto.thumb, alt: '', loading: 'lazy', draggable: false }) : el('span', { cls: 'ge-item-empty', textContent: 'neu' }));
    grid.append(b);
    return { name, b };
  });
  const none = button('Keine', () => {
    if (saving) return;
    weg.clear();
    draw();
  });
  none.title = 'Alle Markierungen aufheben';
  const go = button('', () => void loeschen(), 'ge-btn ge-btn--main');
  const draw = () => {
    for (const t of tiles) t.b.setAttribute('aria-pressed', String(weg.has(t.name)));
    go.textContent = weg.size ? `${fotosText(weg.size)} löschen` : 'Löschen';
    go.disabled = none.disabled = saving || !weg.size;
  };

  d.body.append(el('p', { cls: 'ge-muted', textContent: `${fotosText(names.length)}. Antippen markiert ein Foto, noch einmal antippen nimmt die Markierung zurück.` }), grid);
  const close = () => void (saving || d.node.close());
  d.foot.append(button('Schließen', close), none, el('span', { cls: 'ge-top-spacer' }), go);
  d.node.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  draw();
  d.node.showModal();
  if (weg.size) tiles.find((t) => weg.has(t.name))?.b.scrollIntoView({ block: 'center' });

  async function loeschen() {
    const mine = ohneFotos(base, weg);
    if (!base.sammlung && !mine.items.some((i) => i.typ === 'foto')) return d.say('Mindestens ein Foto muss im Album bleiben.', 'err');
    const n = weg.size;
    const ok = await editorApi.ask(
      `${fotosText(n)} aus „${album.titel}“ löschen? ${n === 1 ? 'Es verschwindet' : 'Sie verschwinden'} von der Website. In der öffentlichen Historie auf GitHub ${n === 1 ? 'bleibt es' : 'bleiben sie'} aber auffindbar.`,
      'Löschen',
    );
    if (!ok) return;
    saving = true;
    draw();
    d.say('Lösche …');
    try {
      await speichereAlbum(token, album, base, mine, `Album „${album.titel}“: ${fotosText(n)} gelöscht (Editor)`);
    } catch (err) {
      saving = false;
      draw();
      return d.say((err as Error).message, 'err');
    }
    d.node.close();
    editorApi.say(`${fotosText(n)} gelöscht. In etwa 3–5 Minuten ${n === 1 ? 'ist es' : 'sind sie'} von der Website verschwunden.`, 'ok', true);
  }
}
