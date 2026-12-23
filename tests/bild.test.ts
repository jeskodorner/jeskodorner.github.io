// node --test tests/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import exifr from 'exifr';
import sharp from 'sharp';
import { withCopyright } from '../src/lib/jpeg-exif.ts';
import { MUSTER, isDark, muster } from '../src/lib/muster.ts';

test('Urheber-EXIF: lesbar, sonst nichts (kein GPS), Bild bleibt heil', async () => {
  const plain = await sharp({ create: { width: 20, height: 10, channels: 3, background: '#369' } }).jpeg().toBuffer();
  const out = Buffer.from(withCopyright(new Uint8Array(plain), '© Jesko Dorner'));
  const data = await exifr.parse(out, { tiff: true, exif: true, gps: true });
  assert.equal(data.Software, 'jeskodorner-web');
  assert.equal(data.latitude, undefined);
  assert.match(data.Copyright, /Jesko Dorner/);
  assert.equal((await sharp(out).metadata()).width, 20);
});

test('dunkle Fotos werden nicht groß, solange hellere da sind', () => {
  assert.ok(isDark('#200c0d'));
  assert.ok(!isDark('#808080'));
  assert.ok(!isDark('var(--ph)'));
  const ratios = [1.5, 0.667, 1.5, 1.5, 0.667, 1.5, 1.333, 1.5, 0.75];
  let worst = 0;
  for (const { key } of MUSTER) {
    for (let seed = 1; seed <= 20; seed++) {
      for (let n = 2; n <= ratios.length; n++) {
        const items = ratios.slice(0, n).map((ratio, k) => ({ id: String(k), ratio, dunkel: k % 3 === 0 }));
        const tiles = muster(key, items, seed);
        assert.equal(tiles.length, n);
        const area = (dark: boolean) => Math.max(...tiles.filter((t) => items[Number(t.id)]!.dunkel === dark).map((t) => t.b * t.h));
        worst = Math.max(worst, area(true) / area(false));
      }
    }
    // sind alle dunkel, ändert sich nichts
    const all = ratios.map((ratio, k) => ({ id: String(k), ratio }));
    assert.deepEqual(muster(key, all.map((i) => ({ ...i, dunkel: true })), 3), muster(key, all, 3));
  }
  assert.ok(worst <= 1.05, `größtes dunkles / größtes helles Foto: ${worst.toFixed(2)}`);
});
