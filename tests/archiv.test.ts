/** Automatik des Archivs: lückenlos, ohne Überlappung, eigene Größen bleiben, neue Alben fließen ein; Handy ruhig */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COLS, overlap } from '../src/lib/raster.ts';
import { MIN_B, MIN_H, anordnen, handyAnordnung, type Karte, type Platz } from '../src/lib/archiv-auto.ts';
import { formatArchiv, ordneArchiv, sanitizeArchiv } from '../src/scripts/gestalten/model.ts';

let s = 7;
const zufall = () => (s = (s * 16807) % 2147483647) / 2147483647;
const formate = [0.667, 0.75, 1, 1.25, 1.333, 1.5, 1.5, 1.333, 1.9];
const karten = (n: number): Karte[] => Array.from({ length: n }, (_, i) => ({ id: `k${i}`, ratio: formate[Math.floor(zufall() * formate.length)]! }));

function pruefe(k: Karte[], p: Platz[], luecken = 0) {
  assert.deepEqual(p.map((t) => t.id).sort(), k.map((t) => t.id).sort());
  for (const t of p) assert.ok(t.x >= 1 && t.y >= 1 && t.x + t.b <= COLS + 1 && t.b > 0 && t.h > 0, JSON.stringify(t));
  p.forEach((a, i) => p.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), `${JSON.stringify(a)} ${JSON.stringify(b)}`)));
  const hoehe = Math.max(0, ...p.map((t) => t.y + t.h - 1));
  const frei = 1 - p.reduce((a, t) => a + t.b * t.h, 0) / (hoehe * COLS || 1);
  assert.ok(frei <= luecken + 1e-9, `Lücke ${frei}`);
}

test('ohne eigene Größen: volle Reihen in der Reihenfolge der Alben', () => {
  for (let n = 1; n < 50; n++) {
    const k = karten(n);
    const p = anordnen(k);
    pruefe(k, p);
    assert.deepEqual(p.map((t) => t.id), k.map((t) => t.id));
  }
});

test('eine größer gezogene Karte behält ihre Größe, der Rest baut sich lückenlos darum', () => {
  for (let r = 0; r < 400; r++) {
    const k = karten(12 + Math.floor(zufall() * 40));
    const start = anordnen(k);
    const t = start[Math.floor(zufall() * (start.length - 6))]!;
    const b = Math.min(94, t.b + 10 + Math.floor(zufall() * 40));
    const e = { ...t, b, x: Math.min(t.x, COLS + 1 - b), h: t.h + Math.floor(zufall() * 40) };
    const p = anordnen(k, [e]);
    pruefe(k, p);
    const neu = p.find((q) => q.id === e.id)!;
    assert.ok(Math.abs(neu.b - e.b) < MIN_B && neu.h === e.h, `${JSON.stringify(e)} ${JSON.stringify(neu)}`);
    // Noch einmal mit dem gezeigten Platz: nichts springt
    assert.deepEqual(anordnen(k, [neu]), p);
  }
});

test('mehrere eigene Karten, auch überlappend oder ganz unten: nie Überlappung, nie ein Album verloren', () => {
  let max = 0;
  for (let r = 0; r < 600; r++) {
    const k = karten(1 + Math.floor(zufall() * 45));
    const eigen = k.filter(() => zufall() < 0.2).map((t) => ({
      id: t.id, x: 1 + Math.floor(zufall() * 110), y: 1 + Math.floor(zufall() * 600), b: 6 + Math.floor(zufall() * 114), h: 6 + Math.floor(zufall() * 90),
    }));
    const p = anordnen(k, [...eigen, { id: 'gibt-es-nicht', x: 1, y: 1, b: 60, h: 60 }]);
    pruefe(k, p, 0.35);
    max = Math.max(max, 1 - p.reduce((a, t) => a + t.b * t.h, 0) / (Math.max(...p.map((t) => t.y + t.h - 1)) * COLS));
  }
  assert.ok(max < 0.12, `größte Lücke ${max}`);
});

test('neues Album: fließt ein, die eigene Karte bleibt groß', () => {
  const k = karten(30);
  const e = { id: 'k9', x: 1, y: 90, b: 80, h: 70 };
  const neu = [{ id: 'neu', ratio: 1.5 }, ...k];
  const p = anordnen(neu, [e]);
  pruefe(neu, p);
  assert.equal(p[0]!.id, 'neu');
  const t = p.find((q) => q.id === 'k9')!;
  assert.deepEqual([t.x, t.b, t.h], [1, 80, 70]);
  assert.ok(MIN_H > 0);
});

test('Handy: Querformat voll, Hochformate gleich hoch zu zweit, Reihenfolge fast gleich', () => {
  for (let r = 0; r < 200; r++) {
    const k = karten(40);
    const p = handyAnordnung(k);
    assert.deepEqual(p.map((t) => t.id).sort(), k.map((t) => t.id).sort());
    for (let i = 0; i < p.length; i++) {
      const t = p[i]!;
      const ratio = k.find((q) => q.id === t.id)!.ratio;
      if (t.anteil === 1) {
        assert.equal(t.ar, Math.max(0.8, ratio));
        continue;
      }
      const o = p[++i]!;
      assert.ok(Math.abs(t.anteil + o.anteil - 1) < 1e-9 && ratio < 1.1);
      assert.ok(Math.abs(t.anteil / t.ar - o.anteil / o.ar) < 1e-9, 'gleich hoch');
    }
    p.forEach((t, i) => assert.ok(Math.abs(i - k.findIndex((q) => q.id === t.id)) <= 6));
  }
});

test('Datei: alte feste Plätze gelten nicht mehr, Titelbild bleibt; speichern und lesen ändert nichts', () => {
  const raw = JSON.parse(fs.readFileSync(new URL('../src/data/layouts/_archiv.json', import.meta.url), 'utf8'));
  let id = 1;
  const alben = [...new Set<string>([...raw.kacheln.map((k: any) => k.album), 'neues-album'])].map((bild) => ({ bild }));
  const lesen = (r: unknown) => ordneArchiv(sanitizeArchiv(r, alben.map((a) => a.bild), () => id++), alben, () => 1.5);
  const tiles = lesen(raw) as any[];
  assert.equal(tiles.length, alben.length);
  for (const k of raw.kacheln) if (k.bild) assert.equal(tiles.find((t) => t.bild === k.album).titelbild, k.bild);

  const t = tiles[4];
  Object.assign(t, { x: 1, b: 80, h: 70, eigen: true });
  const neu = ordneArchiv(tiles, alben, () => 1.5, [t.id]);
  const text = formatArchiv(neu);
  assert.equal(JSON.parse(text).kacheln.filter((k: any) => k.x).length, raw.automatik ? raw.kacheln.filter((k: any) => k.x).length + 1 : 1);
  const wieder = lesen(JSON.parse(text));
  assert.equal(formatArchiv(wieder), text);
  assert.deepEqual(wieder.map((k: any) => [k.bild, k.x, k.y, k.b, k.h]), neu.map((k: any) => [k.bild, k.x, k.y, k.b, k.h]));
  for (const kaputt of [null, 5, {}, { kacheln: [null, 3, { album: 7 }] }, { automatik: true, kacheln: [{ album: alben[0]!.bild, x: 'a', y: 1, b: 1, h: 1 }] }]) assert.equal(lesen(kaputt).length, alben.length);
});
