import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
// @ts-ignore – reines Skript ohne Typen
import { fixCms } from '../scripts/fix-cms.mjs';
// @ts-ignore
import { albumRedirects } from '../scripts/lib/album-addresses.mjs';

const album = (slug: string, extra = '', files = ['a.jpg', 'b.jpg']) =>
  `---\ntitle: Test\nslug: ${slug}\ndate: 2026-01-01\n${extra}images:\n${files.map((f) => `  - file: /alben/x/images/${f}\n    alt: Foto\n`).join('')}---\n\nEin Text.\n`;

async function repo(albums: Record<string, string>, history: object = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cms-'));
  for (const [f, t] of Object.entries(albums)) {
    await fs.mkdir(path.join(root, 'src/content/galleries', f), { recursive: true });
    await fs.writeFile(path.join(root, 'src/content/galleries', f, 'index.md'), t);
  }
  await fs.writeFile(path.join(root, 'src/content/alte-adressen.json'), JSON.stringify(history));
  const read = (f: string) => fs.readFile(path.join(root, 'src/content/galleries', f, 'index.md'), 'utf8');
  return { root, read, slug: async (f: string) => /^slug: (.*)$/m.exec(await read(f))?.[1] ?? '' };
}
const pub = (slug: string) => ({ slug, visibility: 'public', frueher: [] });

test('Privat ohne Zufallsteil (18.12.2026): bekommt einen, einmalig, ohne Weiterleitung und ohne ihn auszugeben', async () => {
  const r = await repo({ schilf: album('schilf-2020', 'visibility: unlisted\n') }, { schilf: pub('schilf-2020') });
  const notes = await fixCms(r.root);
  const slug = await r.slug('schilf');
  assert.match(slug, /^schilf-2020-[a-z0-9]{6}$/);
  assert.ok(!notes.join().includes(slug));
  assert.match(await r.read('schilf'), /Ein Text\.\n$/);
  assert.deepEqual(await albumRedirects(r.root), {});
  assert.deepEqual(await fixCms(r.root), []);
  assert.equal(await r.slug('schilf'), slug);
});

test('Privat mit einer bisher öffentlichen Adresse, die nur zufällig passt: neuer Zufallsteil', async () => {
  const r = await repo({ d: album('ostsee-daenemark', 'visibility: unlisted\n') }, { d: pub('ostsee-daenemark') });
  await fixCms(r.root);
  assert.match(await r.slug('d'), /^ostsee-daenemark-[a-z0-9]{6}$/);
});

test('Private Adresse mit Zufallsteil bleibt', async () => {
  const t = album('schilf-4abcde', 'visibility: unlisted\n');
  const r = await repo({ s: t }, { s: { slug: 'schilf-4abcde', visibility: 'unlisted', frueher: [{ slug: 'schilf', visibility: 'public' }] } });
  assert.deepEqual(await fixCms(r.root), []);
  assert.equal(await r.read('s'), t);
});

test('Ungültige und doppelte Adressen; das ältere Album behält seine', async () => {
  const r = await repo({ a: album('meer'), b: album('meer'), c: album('Süßes Meer') }, { a: pub('wald'), b: pub('meer') });
  await fixCms(r.root);
  assert.deepEqual([await r.slug('a'), await r.slug('b'), await r.slug('c')], ['meer-2', 'meer', 'suesses-meer']);
});

test('Doppeltes Foto und fehlendes Titelbild', async () => {
  const r = await repo({ a: album('a', 'cover: /alben/x/images/weg.jpg\n', ['a.jpg', 'b.jpg', 'a.jpg']) });
  assert.equal((await fixCms(r.root)).length, 2);
  const t = await r.read('a');
  assert.equal(t.match(/a\.jpg/g)?.length, 1);
  assert.ok(!t.includes('cover'));
});

test('Die echten Alben sind in Ordnung und bleiben unverändert', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cms-echt-'));
  const src = path.join(import.meta.dirname, '..');
  await fs.mkdir(path.join(root, 'src'));
  await fs.cp(path.join(src, 'src/content'), path.join(root, 'src/content'), { recursive: true, filter: (f) => !/\.(jpe?g|png)$/i.test(f) });
  assert.deepEqual(await fixCms(root), []);
  assert.equal(spawnSync('diff', ['-rq', '-x', '*.jpg', '-x', '*.jpeg', '-x', '*.png', path.join(src, 'src/content'), path.join(root, 'src/content')]).status, 0);
});
