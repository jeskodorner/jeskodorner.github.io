// node --test tests/*.test.ts  (ohne zusätzliche Pakete)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  COLS, REF_G, REF_U, autoPhone, factorOf, overlap, phonePlaces, pixelRatio, scalePos, type PhoneItem, type Pos,
} from '../src/lib/raster.ts';
import { MUSTER, avoid, muster, pickMuster, type MItem } from '../src/lib/muster.ts';
import { format, formatPage, resize, sanitize, sanitizePage, type Foto } from '../src/scripts/gestalten/model.ts';

test('Umrechnung 12 → 120: an jeder Breite auf den Pixel gleich', () => {
  assert.equal(factorOf({}), 10);
  assert.equal(factorOf({ spalten: 120 }), 1);
  assert.deepEqual(scalePos({ x: 3, y: 5, b: 4, h: 6 }, 10), { x: 21, y: 41, b: 40, h: 60 });
  for (const [W, g] of [[1224, 16], [900, 14], [650, 12]] as const) {
    const old = (W + g) / 12;
    const u = (W + g) / COLS;
    for (let x = 1; x <= 12; x++)
      for (let b = 1; b <= 13 - x; b++) {
        const n = scalePos({ x, y: x, b, h: b }, 10);
        assert.ok(Math.abs((n.x - 1) * u - (x - 1) * old) < 1e-6);
        assert.ok(Math.abs(n.b * u - g - (b * old - g)) < 1e-6);
      }
  }
});

test('alle gespeicherten Layouts: umrechnen, speichern, erneut lesen ändert nichts', () => {
  const dir = new URL('../src/data/layouts/', import.meta.url);
  let id = 1;
  for (const file of fs.readdirSync(dir)) {
    if (file === '_archiv.json') continue; // eigene Automatik, siehe archiv.test.ts
    const raw = JSON.parse(fs.readFileSync(new URL(file, dir), 'utf8'));
    const page = file === '_film.json' ? 'film' : undefined;
    const names: string[] = raw.kacheln.flatMap((k: any) => k.kreisel ?? [k.film ?? k.bild ?? k.video]);
    const fotos: Foto[] = [...new Set(names)].map((bild) => ({ bild, thumb: '', gross: '', ratio: 1 }));
    const read = (r: unknown) =>
      page ? sanitizePage(r, page, new Set(names), () => id++).kacheln : sanitize(r, fotos, () => id++).kacheln;
    const once = read(raw);
    assert.equal(once.length, raw.kacheln.length, file);
    const f = factorOf(raw);
    const strip = (p: Pos) => [p.x, p.y, p.b, p.h].join();
    assert.deepEqual(once.map(strip).sort(), raw.kacheln.map((k: any) => strip(scalePos(k, f))).sort(), file);
    const text = page ? formatPage(once, page) : format(once);
    assert.equal(JSON.parse(text).spalten, COLS);
    const twice = read(JSON.parse(text));
    assert.equal(page ? formatPage(twice, page) : format(twice), text, file);
  }
});

const SETS: Record<string, (i: number) => number> = {
  gemischt: (i) => [0.667, 1.5, 0.8, 1.5, 0.667, 1, 1.778][i % 7]!,
  hoch: () => 0.667,
  quer: () => 1.5,
};
const crop = (r: number, target: number) => 1 - Math.min(r, target) / Math.max(r, target);

test('Muster: 1 bis 60 Fotos ohne Überlappung, Beschnitt höchstens 12 %, nichts Winziges, deterministisch', () => {
  const worst: Record<string, { crop: number; side: number }> = {};
  for (const m of MUSTER) {
    const w = (worst[m.key] = { crop: 0, side: Infinity });
    for (const [name, ratio] of Object.entries(SETS))
      for (let n = 1; n <= 60; n++)
        for (const seed of n <= 12 ? [1, 2, 3, 4] : [1]) {
          const items: MItem[] = Array.from({ length: n }, (_, i) => ({ id: `f${i}`, ratio: ratio(i), prio: i === 0 || i === 7 }));
          const tiles = muster(m.key, items, seed);
          const at = `${m.key} ${name} n=${n} seed=${seed}`;
          assert.deepEqual(tiles.map((t) => t.id).sort(), items.map((i) => i.id).sort(), at);
          assert.deepEqual(muster(m.key, items, seed), tiles, at);
          for (const [i, t] of tiles.entries()) {
            assert.ok([t.x, t.y, t.b, t.h].every(Number.isInteger), at);
            assert.ok(t.x >= 1 && t.y >= 1 && t.x + t.b <= COLS + 1, `${at}: ${JSON.stringify(t)}`);
            for (const o of tiles.slice(i + 1)) assert.ok(!overlap(t, o), `${at}: ${t.id}/${o.id}`);
            const c = crop(pixelRatio(t), items.find((p) => p.id === t.id)!.ratio);
            const side = Math.min(t.b, t.h) * REF_U - REF_G;
            w.crop = Math.max(w.crop, c);
            w.side = Math.min(w.side, side);
            assert.ok(c <= 0.12, `${at}: Beschnitt ${c}`);
            assert.ok(side >= 150, `${at}: Kante ${side}px`);
          }
          // Reihenfolge grob erhalten: kein Foto rückt (von oben nach unten gelesen) weit von seinem Platz
          const order = [...tiles].sort((a, b) => a.y - b.y || a.x - b.x).map((t) => Number(t.id.slice(1)));
          order.forEach((v, i) => assert.ok(Math.abs(v - i) <= 6, `${at}: Reihenfolge ${order.join()}`));
        }
  }
  console.log('# schlechtester Beschnitt / kleinste Kante je Muster:', Object.entries(worst).map(([k, v]) => `${k} ${(v.crop * 100).toFixed(1)}% ${Math.round(v.side)}px`).join(' | '));
});

test('Muster unterscheiden sich; Nachbarn nie gleich; gesperrte Kacheln bleiben frei', () => {
  const items: MItem[] = Array.from({ length: 8 }, (_, i) => ({ id: `f${i}`, ratio: SETS.gemischt!(i) }));
  const shapes = MUSTER.map((m) => JSON.stringify(muster(m.key, items, 1)));
  assert.equal(new Set(shapes).size, MUSTER.length);
  let prev = pickMuster(items, 0);
  for (let s = 0; s < 50; s++) {
    const next = pickMuster(items, s, prev);
    assert.notEqual(next, prev);
    prev = next;
  }
  const fixed = { x: 1, y: 30, b: 60, h: 40 };
  const around = avoid(muster('mosaik', items, 1), [fixed]);
  around.forEach((t, i) => {
    assert.ok(!overlap(t, fixed));
    around.slice(i + 1).forEach((o) => assert.ok(!overlap(t, o)));
  });
});

const item = (bild: string, x: number, y: number, b: number, h: number, more: Partial<PhoneItem> = {}): PhoneItem => ({
  x, y, b, h, kind: 'bild', files: [bild], ...more,
});

test('Handy automatisch: nur passende Nachbarn paaren, gleich hoch, kein einzelnes schmales Foto', () => {
  const p = autoPhone([
    item('a', 1, 1, 40, 60),
    item('b', 41, 1, 40, 60),
    item('c', 81, 1, 40, 60),
    item('d', 1, 61, 120, 80),
    item('e', 1, 141, 60, 40),
    item('f', 61, 141, 60, 40),
    item('g', 1, 181, 40, 60, { prio: true }),
    item('h', 41, 181, 40, 60),
  ]);
  assert.deepEqual(p.map((v) => v.span), [1, 1, 2, 2, 2, 2, 2, 2]);
  assert.equal(p[0]!.ar, p[1]!.ar);
  // verschiedene Formate, nicht nebeneinander → nicht paaren
  assert.deepEqual(autoPhone([item('a', 1, 1, 60, 60), item('b', 1, 61, 40, 60)]).map((v) => v.span), [2, 2]);
});

test('Handy eigene Sortierung: Fehlende fallen weg, neue hinten, ausgeblendet, einzelnes halb wird ganz', () => {
  const items = [item('a', 1, 1, 40, 60), item('b', 41, 1, 40, 60), item('neu', 81, 1, 40, 60), item('v.mp4', 1, 61, 60, 40, { kind: 'video' })];
  const p = phonePlaces(items, [
    { video: 'v.mp4', breite: 'halb' },
    { bild: 'gelöscht.jpg', breite: 'halb' },
    { bild: 'b', breite: 'halb' },
    { bild: 'a', breite: 'ganz', aus: true },
  ]);
  assert.deepEqual(p.map((v) => v.order), [2, 1, 3, 0]);
  assert.deepEqual(p.map((v) => v.hidden), [true, false, false, false]);
  assert.deepEqual(p.map((v) => v.span), [2, 1, 2, 1]); // a ausgeblendet, „neu“ allein → ganz
  assert.equal(p[3]!.ar, p[1]!.ar);
  assert.equal(phonePlaces(items, [{ bild: 'a', breite: 'halb' }, { video: 'v.mp4', breite: 'ganz' }])[0]!.span, 2);
});

test('Speichern mit Handy-Sortierung, Video, Sperre und Verhältnis', () => {
  const fotos: Foto[] = [{ bild: 'a.jpg', thumb: '', gross: '', ratio: 1.5 }, { bild: 'v.mp4', thumb: '', gross: '', ratio: 1.78, video: '/videos/v.mp4' }];
  let id = 1;
  const raw = {
    version: 2, spalten: 120,
    kacheln: [{ video: 'v.mp4', x: 1, y: 1, b: 60, h: 34, fest: true }, { bild: 'a.jpg', x: 61, y: 1, b: 60, h: 40, verhaeltnis: '3:2' }],
    handy: [{ bild: 'a.jpg', breite: 'ganz' }, { video: 'v.mp4', breite: 'ganz', aus: true }],
  };
  const s = sanitize(raw, fotos, () => id++);
  assert.deepEqual(JSON.parse(format(s.kacheln, s.handy)), raw);
  assert.deepEqual(JSON.parse(format([], s.handy)).kacheln, []);
});

test('Größe ziehen: alle Seiten, Verhältnis bleibt, bleibt in der Fläche', () => {
  const start = { x: 41, y: 41, b: 40, h: 40 };
  assert.deepEqual(resize(start, 'w', -10, 0), { x: 31, y: 41, b: 50, h: 40 });
  assert.deepEqual(resize(start, 'n', 0, -5), { x: 41, y: 36, b: 40, h: 45 });
  assert.deepEqual(resize(start, 'e', 999, 0), { x: 41, y: 41, b: 80, h: 40 });
  for (const h of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const) {
    const r = resize(start, h, h.includes('w') ? -12 : 12, h.includes('n') ? -12 : 12, 1.5);
    assert.ok(Math.abs(pixelRatio(r) - 1.5) < 0.06, h);
  }
});
