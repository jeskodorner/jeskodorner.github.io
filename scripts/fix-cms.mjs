#!/usr/bin/env node
/**
 * node scripts/fix-cms.mjs   (läuft automatisch bei GitHub vor slug-history.mjs, siehe .github/workflows/deploy.yml)
 *
 * Korrigiert Album-Angaben aus dem CMS, die sonst den ganzen Bau abbrechen (seit 23.12.2026). Anlass: Am 18.12.2026 stand
 * „Schilf“ auf „Privat“, aber ohne Zufallsteil in der Adresse – danach scheiterte jeder Bau, auch für andere Alben.
 *   1. Privates Album ohne Zufallsteil, oder mit einer Adresse, die schon öffentlich war: Zufallsteil anhängen.
 *   2. Adresse leer, ungültig oder schon vergeben: gültige, freie Adresse eintragen.
 *   3. Dasselbe Foto doppelt in der Liste: nur das erste bleibt.
 *   4. Titelbild, das nicht (mehr) im Album ist: Angabe entfernen – dann gilt das erste Foto.
 * Stimmt alles, bleibt die Datei Zeichen für Zeichen gleich. Geheime Adressen stehen nie in der Ausgabe.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseDocument, isSeq, isMap } from 'yaml';
import { ROOT, slugify, randomSuffix, splitFrontmatter, joinFrontmatter } from './lib/util.mjs';
import { HISTORY_FILE } from './lib/album-addresses.mjs';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SECRET = /-[a-z0-9]{6,}$/; // wie in src/content.config.ts
const nameOf = (v) => String(v ?? '').trim().split('/').pop();

export async function fixCms(root) {
  const dir = path.join(root, 'src/content/galleries');
  const history = JSON.parse(await fs.readFile(path.join(root, HISTORY_FILE), 'utf8').catch(() => '{}'));
  const albums = [];
  for (const e of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(dir, e.name, 'index.md');
    const text = e.isDirectory() ? await fs.readFile(file, 'utf8').catch(() => '') : '';
    if (!text) continue;
    const { yaml, body } = splitFrontmatter(text);
    const doc = parseDocument(yaml);
    if (!doc.errors.length && isMap(doc.contents)) albums.push({ folder: e.name, file, body, doc, slug: String(doc.get('slug') ?? '').trim() });
  }

  const notes = [];
  // Wer seine Adresse schon vorher hatte, behält sie bei einem Zusammenstoß
  const taken = new Set(albums.filter((a) => history[a.folder]?.slug === a.slug).map((a) => a.slug));
  for (const a of albums) {
    const { folder, doc } = a;
    const before = notes.length;
    const known = history[folder];
    let slug = a.slug;
    if (!SLUG.test(slug)) slug = slugify(slug) || slugify(String(doc.get('title') ?? '')) || slugify(folder);
    if (doc.get('visibility') === 'unlisted') {
      const wasPublic = [known, ...(known?.frueher ?? [])].some((k) => k?.visibility === 'public' && k.slug === slug);
      if (!SECRET.test(slug) || wasPublic) slug = `${slug}-${randomSuffix()}`;
    }
    if (known?.slug !== slug) for (let n = 2, base = slug; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    if (slug !== a.slug) {
      doc.set('slug', slug);
      notes.push(`${folder}: Adresse korrigiert (steht im CMS im Feld „Adresse“)`);
    }

    const images = doc.get('images', true);
    if (isSeq(images)) {
      const seen = new Set();
      const once = images.items.filter((it) => {
        const f = isMap(it) ? nameOf(it.get('file')) : '';
        return !f || (!seen.has(f) && seen.add(f));
      });
      if (once.length < images.items.length) {
        notes.push(`${folder}: ${images.items.length - once.length} doppelte(s) Foto(s) aus der Liste genommen`);
        images.items = once;
      }
      const cover = nameOf(doc.get('cover'));
      if (cover && !seen.has(cover)) {
        doc.delete('cover');
        notes.push(`${folder}: Titelbild ist nicht mehr im Album – es gilt das erste Foto`);
      }
    }
    if (notes.length > before) await fs.writeFile(a.file, joinFrontmatter(doc.toString({ lineWidth: 0 }), a.body));
  }
  return notes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) for (const n of await fixCms(ROOT)) console.log(n);
