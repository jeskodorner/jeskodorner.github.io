// node --test tests/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'yaml';
import { editAlbum, readData, splitAlbum } from '../src/lib/album-yaml.ts';
import { addToAlbum, editMeta, merge, newAlbum, ohneFotos, readFelder, uniqueName, type Felder } from '../src/lib/album-edit.ts';

const dir = new URL('../src/content/galleries/', import.meta.url);
const albums = fs
  .readdirSync(dir, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => ({ folder: e.name, text: fs.readFileSync(new URL(`${e.name}/index.md`, dir), 'utf8') }));
const get = (folder: string) => albums.find((a) => a.folder === folder)!.text;
const copy = (f: Felder): Felder => structuredClone(f);
/** Zeilen, die nur in einem der beiden Texte stehen */
function diff(a: string, b: string) {
  const count = new Map<string, number>();
  for (const l of a.split('\n')) count.set(l, (count.get(l) ?? 0) + 1);
  const added: string[] = [];
  for (const l of b.split('\n')) {
    if (count.get(l)) count.set(l, count.get(l)! - 1);
    else added.push(l);
  }
  return { added, removed: [...count].flatMap(([l, n]) => Array<string>(n).fill(l)) };
}

test('alle Alben: ohne Änderung zeichengenau gleich', () => {
  assert.ok(albums.length > 40);
  for (const { folder, text } of albums) {
    assert.equal(editAlbum(text, {}), text, folder);
    const base = readFelder(text);
    const m = merge(folder, base, copy(base), text);
    assert.deepEqual(m.konflikte, [], folder);
    assert.equal(m.text, text, folder);
  }
});

test('alle Alben: ein Feld ändern fasst nur seine Zeilen an', () => {
  for (const { folder, text } of albums) {
    const base = readFelder(text);
    const mine = copy(base);
    mine.title = 'Neuer Titel: mit Doppelpunkt';
    const { added, removed } = diff(text, merge(folder, base, mine, text).text);
    assert.equal(added.length, 1, folder);
    assert.ok(removed.length >= 1 && /title|^\s/.test(removed[0]!), folder);
    assert.equal(readData(merge(folder, base, mine, text).text).title, mine.title);
  }
});

test('alle Alben: Reihenfolge umdrehen, ein Foto entfernen, Beschreibung ändern', () => {
  for (const { folder, text } of albums) {
    const base = readFelder(text);
    const mine = copy(base);
    mine.items.reverse();
    if (mine.items.length > 2) mine.items.splice(1, 1);
    mine.items[0]!.alt = 'Zwei Menschen am Meer';
    const m = merge(folder, base, mine, text);
    assert.deepEqual(m.konflikte, [], folder);
    assert.deepEqual(readFelder(m.text).items.map((i) => [i.name, i.alt]), mine.items.map((i) => [i.name, i.alt]), folder);
    const before = readData(text);
    const after = readData(m.text);
    for (const k of Object.keys(before)) {
      if (!['images', 'videos', 'cover', 'portfolio', 'mappe'].includes(k)) assert.deepEqual(after[k], before[k], `${folder} ${k}`);
    }
    for (const name of m.removedFotos) assert.ok(!m.text.includes(`/images/${name}`), `${folder} ${name}`);
  }
});

const SAMPLE = `---
# Kommentar oben
title: "Alt" # bleibt
slug: test
date: 2025-01-03
description: >-
  Zeile eins

  Zeile zwei
unbekannt:
  - a: 1
    b: [x, y]
themen:
- street
visibility: public
portfolio:
  zeigen: false   # aus
  extra: 7
images:
  # erstes
  - file: /alben/t/images/a.jpg
    alt: A
    exif:
      camera: X
  - file: /alben/t/images/b.jpg
    alt: B
# Ende
---

Text unter dem Kopf: title: nicht anfassen
`;

test('Kommentare, unbekannte Felder und Text bleiben zeichengenau', () => {
  const base = readFelder(SAMPLE);
  const mine = copy(base);
  mine.title = 'Neu';
  mine.date = '2025-02-01';
  mine.zeigen = true;
  mine.themen = ['street', 'reisen'];
  mine.items.reverse();
  const out = merge('t', base, mine, SAMPLE).text;
  assert.equal(
    out,
    SAMPLE.replace('title: "Alt" # bleibt', 'title: Neu # bleibt')
      .replace('date: 2025-01-03', 'date: 2025-02-01')
      .replace('- street\n', '- street\n- reisen\n')
      .replace('zeigen: false   # aus', 'zeigen: true   # aus')
      .replace(
        /  # erstes\n[\s\S]*alt: B\n/,
        '  - file: /alben/t/images/b.jpg\n    alt: B\n  # erstes\n  - file: /alben/t/images/a.jpg\n    alt: A\n    exif:\n      camera: X\n',
      ),
  );
});

test('Titelbild und Ausschnitt', () => {
  const text = get('dollgow-neujahr-2025');
  const base = readFelder(text);
  assert.equal(base.titelbild, 'dscf0888.jpg');
  const mine = { ...copy(base), titelbild: 'dscf0797.jpg', fokus: '1;-2' };
  const d = readData(merge('dollgow-neujahr-2025', base, mine, text).text) as any;
  assert.equal(d.cover, '/alben/dollgow-neujahr-2025/images/dscf0797.jpg');
  assert.equal(d.portfolio.vorschau, d.cover);
  assert.equal(d.images[1].focus, '1;-2');
  assert.equal(d.mappeVideo, 'dollgow-neujahr-2025.mp4');
});

test('Album ohne Portfolio-Block: wird ergänzt', () => {
  const text = get('berlin');
  const base = readFelder(text);
  const out = merge('berlin', base, { ...copy(base), zeigen: true }, text).text;
  assert.deepEqual(diff(text, out).added, ['portfolio:', '  zeigen: true']);
  assert.deepEqual(diff(text, out).removed, []);
});

test('zwischenzeitliche CMS-Änderung: nur eigene Felder; echter Konflikt wird gemeldet', () => {
  const text = get('berlin');
  const base = readFelder(text);
  const cms = text.replace('location: Berlin', 'location: Mitte').replace('Reihen roter Sitze in einem Saal', 'Vom CMS geändert');
  const mine = { ...copy(base), title: 'Berlin bei Nacht' };
  const ok = merge('berlin', base, mine, cms);
  assert.deepEqual(ok.konflikte, []);
  assert.equal(ok.text, cms.replace('title: Berlin\n', 'title: Berlin bei Nacht\n'));
  const clash = merge('berlin', base, mine, text.replace('title: Berlin\n', 'title: Anders\n'));
  assert.deepEqual(clash.konflikte, ['Titel']);
  assert.ok(clash.text.includes('title: Anders'));
  // CMS hat ein Foto ergänzt, hier wurde umsortiert: das neue hängt hinten
  const more = text.replace(/\n---\n$/, '\n  - file: /alben/berlin/images/neu.jpg\n    alt: Neu\n---\n');
  const rev = copy(base);
  rev.items.reverse();
  const merged = merge('berlin', base, rev, more);
  assert.deepEqual(merged.konflikte, []);
  assert.equal(readFelder(merged.text).items.at(-1)!.name, 'neu.jpg');
});

test('Videos: hinzufügen, Position, verschieben, entfernen', () => {
  const text = get('berlin');
  const added = addToAlbum('berlin', text, [
    { typ: 'foto', name: 'neu.jpg', alt: '', w: 2400, h: 1600 },
    { typ: 'video', name: 'berlin-clip.mp4', poster: 'berlin-clip.jpg', alt: '', ton: true, portfolio: false },
  ]);
  assert.equal(diff(text, added).removed.length, 0);
  const d = readData(added) as any;
  assert.equal(d.images.at(-1).alt, 'Berlin, Foto 12 – Querformat, Berlin, Februar 2025');
  assert.deepEqual(d.videos, [{ datei: 'berlin-clip.mp4', poster: 'berlin-clip.jpg', alt: '', ton: true, nach: 12 }]);
  const base = readFelder(added);
  const mine = copy(base);
  mine.items.splice(2, 0, mine.items.pop()!);
  (mine.items[2] as any).portfolio = true;
  const moved = merge('berlin', base, mine, added);
  assert.deepEqual((readData(moved.text) as any).videos[0], { datei: 'berlin-clip.mp4', poster: 'berlin-clip.jpg', alt: '', ton: true, nach: 2, portfolio: true });
  const b2 = readFelder(moved.text);
  const del = copy(b2);
  del.items.splice(2, 1);
  const gone = merge('berlin', b2, del, moved.text);
  assert.equal(gone.removedVideos[0]!.name, 'berlin-clip.mp4');
  assert.deepEqual((readData(gone.text) as any).videos, []);
});

test('mehrere Fotos löschen, auch das Titelbild', () => {
  const text = get('berlin');
  const base = readFelder(text);
  const andere = base.items.filter((i) => i.typ === 'foto' && i.name !== base.titelbild).map((i) => i.name);
  const weg = new Set([base.titelbild, andere[1]!, andere[2]!]);
  const m = merge('berlin', base, ohneFotos(base, weg), text);
  assert.deepEqual(m.konflikte, []);
  assert.deepEqual(new Set(m.removedFotos), weg);
  const nachher = readFelder(m.text);
  assert.equal(nachher.items.length, base.items.length - 3);
  assert.ok(nachher.items.some((i) => i.name === nachher.titelbild));
  for (const name of weg) assert.ok(!m.text.includes(name), name);
  // ohne das Titelbild bleibt es stehen, alle Fotos löschen geht nicht
  assert.equal(ohneFotos(base, new Set([andere[0]!])).titelbild, base.titelbild);
  assert.equal(merge('berlin', base, ohneFotos(base, new Set(base.items.map((i) => i.name))), text).konflikte.length > 0, true);
});

test('neues Album', () => {
  const t = newAlbum('sommer-2026', { title: 'Sommer: 2026', date: '2026-07-01', themen: ['reisen'] }, [{ typ: 'foto', name: 'a.jpg', alt: 'Strand', w: 3, h: 2 }]);
  assert.match(t, /^---\ntitle: "Sommer: 2026"\nslug: sommer-2026\ndate: 2026-07-01\n/);
  assert.deepEqual(parse(splitAlbum(t).yaml).images, [{ file: '/alben/sommer-2026/images/a.jpg', alt: 'Strand' }]);
  const v = newAlbum('clips', { title: 'Clips', date: '2026-12-25', themen: [], text: ' Aus: dem Leben ', beiFilm: true }, [
    { typ: 'foto', name: 'titelbild.jpg', alt: '', w: 16, h: 9 },
    { typ: 'video', name: 'c.mp4', poster: 'c.jpg', alt: '', ton: true, portfolio: false },
  ]);
  assert.match(v, /beiFilm: true\ndatumZeigen: false/);
  assert.match(v, /description: "?Aus: dem Leben"?\n/);
  assert.match(v, /datei: c\.mp4/);
  const d = newAlbum('x', { title: '2025-01-01', date: '2026-07-01', themen: [] }, []);
  assert.match(d, /title: "2025-01-01"/);
});

test('Dateinamen: sauber, eindeutig, nie Vorhandenes', () => {
  const taken = new Set(['img-1.jpg', 'foto.jpg']);
  assert.equal(uniqueName('IMG 1.JPEG', 'jpg', taken), 'img-1-2.jpg');
  assert.equal(uniqueName('img_1.png', 'jpg', taken), 'img-1-3.jpg');
  assert.equal(uniqueName('Ärger & Spaß.heic', 'jpg', taken), 'aerger-und-spass.jpg');
  assert.equal(uniqueName('📷.jpg', 'jpg', taken), 'foto-2.jpg');
  assert.equal(uniqueName('.mov', 'mp4', taken), 'video.mp4');
});

test('meta.json: sortiert, ergänzt, gestrichen', () => {
  const out = JSON.parse(editMeta('{"images":{"b-10.jpg":{},"b-2.jpg":{}}}', { 'a.jpg': { width: 1 } }, ['b-10.jpg']));
  assert.deepEqual(Object.keys(out.images), ['a.jpg', 'b-2.jpg']);
});
