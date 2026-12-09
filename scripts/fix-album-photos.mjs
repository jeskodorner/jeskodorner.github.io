#!/usr/bin/env node
/**
 * node scripts/fix-album-photos.mjs   (läuft automatisch bei GitHub, siehe .github/workflows/deploy.yml)
 *
 * Repariert Foto-Angaben aus dem CMS (seit 23.11.2026). Im Auswahlfenster für Vorschaufoto, Titelbild und Mappe kann
 * man im CMS auch ein Foto neu hochladen – es landet dann nicht im Album, sondern lose in src/content/galleries/
 * (z. B. „/alben/DSCF6580.jpg“), und die Website baut nicht. Dieses Skript:
 *   1. sucht zu jeder solchen Angabe das passende Foto im Album (gleicher Name, Groß/klein und „-1“ egal) und trägt
 *      dessen Pfad ein;
 *   2. gibt es keins, kommt das hochgeladene Foto ins Album (aufbereitet wie bei „Fotos hochladen“) und wird verwendet;
 *   3. löscht danach lose hochgeladene Fotos außerhalb der images-Ordner;
 *   4. schreibt in der Fotoliste überall den vollen Pfad (/alben/<ordner>/images/<datei>), damit das CMS Vorschauen zeigt.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseDocument, isSeq, isMap } from 'yaml';
import { ROOT, loadConfig, slugify, exists, splitFrontmatter, joinFrontmatter, defaultAlt } from './lib/util.mjs';

const config = await loadConfig();
const galleriesRoot = path.join(ROOT, config.galleriesDir);
const sourceRoot = path.join(ROOT, config.sourceDir);
const IMG = /\.(jpe?g|png|webp|avif|tiff?|heic)$/i;

/** Name ohne Endung, klein, ohne angehängtes „-1“, „-2“ … */
const key = (name) => slugify(path.parse(name).name).replace(/-\d+$/, '');
/** „/alben/x/y.jpg“ → Datei im Repo */
const repoFile = (p) => path.join(galleriesRoot, String(p).trim().replace(/^\/?alben\//, ''));

const strays = new Set();
for (const e of await fs.readdir(galleriesRoot, { withFileTypes: true })) {
  if (e.isFile() && IMG.test(e.name)) strays.add(path.join(galleriesRoot, e.name));
}

for (const e of await fs.readdir(galleriesRoot, { withFileTypes: true })) {
  if (!e.isDirectory()) continue;
  const folder = e.name;
  const dir = path.join(galleriesRoot, folder);
  const indexPath = path.join(dir, 'index.md');
  if (!(await exists(indexPath))) continue;
  // lose Fotos direkt im Album-Ordner (nicht in images/) sind ebenfalls Uploads aus dem Auswahlfenster
  for (const f of await fs.readdir(dir)) if (IMG.test(f)) strays.add(path.join(dir, f));

  const text = await fs.readFile(indexPath, 'utf8');
  const { yaml, body } = splitFrontmatter(text);
  let doc = parseDocument(yaml);
  let changed = false;
  const imagesDir = path.join(dir, 'images');
  const listFiles = async () => ((await exists(imagesDir)) ? (await fs.readdir(imagesDir)).filter((f) => IMG.test(f)) : []);
  const own = (f) => `/alben/${folder}/images/${f}`;

  // 0. Fotos, die im CMS direkt in den images-Ordner eines Albums hochgeladen wurden (stehen nicht in der Fotoliste,
  //    z. B. „DSCF6515.jpg“ als Vorschaufoto): wie bei „Fotos hochladen“ aufbereiten und ins Album aufnehmen (seit
  //    23.11.2026 – vorher brach der Bau ab, weil das Foto „im Album nicht“ stand)
  const listed = new Set(
    (doc.get('images')?.toJSON?.() ?? []).map((i) => String(i?.file ?? '').split('/').pop()).filter(Boolean),
  );
  // Unterscheiden (seit 09.12.2026): Steht ein Foto nicht in der Liste, aber in meta.json, war es schon aufbereitet und
  // wurde im CMS aus der Liste gelöscht → Datei und Eintrag weg. Nur Dateien, die auch meta.json nicht kennt, sind neue
  // Uploads. (Vorher galt jede nicht gelistete Datei als Upload – gelöschte Fotos kamen beim Bauen zurück.)
  const metaPath = path.join(dir, 'meta.json');
  const meta = (await exists(metaPath)) ? JSON.parse(await fs.readFile(metaPath, 'utf8')) : { images: {} };
  const known = new Set(Object.keys(meta.images ?? {}));
  const removed = [];
  for (const f of await listFiles()) {
    if (listed.has(f) || !known.has(f)) continue;
    await fs.rm(path.join(imagesDir, f), { force: true });
    delete meta.images[f];
    removed.push(f);
  }
  if (removed.length) {
    await fs.writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    console.log(`  − ${folder}: ${removed.length} im CMS gelöschte(s) Foto(s) entfernt: ${removed.join(', ')}`);
    // Verweise darauf (Vorschaufoto, Titelbild, Mappe) entfernen – dann gilt wieder das erste Foto
    const gone = (v) => removed.includes(String(v ?? '').split('/').pop());
    if (gone(doc.getIn(['portfolio', 'vorschau']))) doc.deleteIn(['portfolio', 'vorschau']);
    if (gone(doc.get('cover'))) doc.delete('cover');
    const fotos = doc.getIn(['portfolio', 'fotos'], true);
    if (fotos?.items) fotos.items = fotos.items.filter((n) => !gone(n?.value ?? n));
    await fs.writeFile(indexPath, joinFrontmatter(doc.toString({ lineWidth: 0 }), body));
  }
  const raw = (await listFiles()).filter((f) => !listed.has(f));
  // Feld „Neue Fotos hinzufügen“ im Album (CMS, seit 09.12.2026): per Drag & Drop in photos-uploads/ hochgeladen.
  // Die Fotos kommen ins Album, das Feld wird danach geleert.
  const neu = (doc.get('neueFotos')?.toJSON?.() ?? doc.get('neueFotos') ?? []);
  const neuFiles = (Array.isArray(neu) ? neu : [neu])
    .map((p) => String(p ?? '').trim())
    .filter(Boolean)
    .map((p) => {
      const clean = p.replace(/^\/+/, '');
      return clean.includes('/') ? path.join(ROOT, clean) : path.join(ROOT, 'photos-uploads', clean);
    });
  if (doc.has('neueFotos')) {
    doc.delete('neueFotos');
    await fs.writeFile(indexPath, joinFrontmatter(doc.toString({ lineWidth: 0 }), body));
  }
  const neuReady = [];
  for (const f of neuFiles) if (await exists(f)) neuReady.push(f);
  if (raw.length || neuReady.length) {
    const src = path.join(sourceRoot, folder);
    await fs.mkdir(src, { recursive: true });
    for (const f of raw) {
      await fs.copyFile(path.join(imagesDir, f), path.join(src, f));
      await fs.rm(path.join(imagesDir, f), { force: true });
    }
    for (const f of neuReady) {
      await fs.copyFile(f, path.join(src, path.basename(f)));
      await fs.rm(f, { force: true });
      raw.push(path.basename(f));
    }
    const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'optimize.mjs'), folder], { stdio: 'inherit', cwd: ROOT });
    if (run.status === 0) console.log(`  + ${folder}: ${raw.length} hochgeladene(s) Foto(s) aufbereitet: ${raw.join(', ')}`);
    // optimize.mjs hat die Fotoliste in index.md ergänzt: Dokument neu einlesen
    const fresh = splitFrontmatter(await fs.readFile(indexPath, 'utf8'));
    doc = parseDocument(fresh.yaml);
    changed = true;
  }
  let present = await listFiles();


  /** passenden Pfad für eine Angabe finden (oder das hochgeladene Foto ins Album holen) */
  const resolve = async (value) => {
    const v = String(value ?? '').trim();
    if (!v) return v;
    const name = v.split('/').pop();
    if (v === own(name) && present.includes(name)) return v;
    const match = present.find((f) => key(f) === key(name));
    if (match) return own(match);
    const upload = repoFile(v);
    if (!(await exists(upload))) return v; // unbekannt – die Prüfung beim Bauen meldet es
    // 2. neues Foto: ins Album aufbereiten
    const src = path.join(sourceRoot, folder);
    await fs.mkdir(src, { recursive: true });
    await fs.copyFile(upload, path.join(src, path.basename(upload)));
    const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'optimize.mjs'), folder], { stdio: 'inherit', cwd: ROOT });
    if (run.status !== 0) return v;
    present = await listFiles();
    const added = present.find((f) => key(f) === key(name)) ?? `${slugify(path.parse(name).name)}.jpg`;
    console.log(`  + ${folder}: neues Foto ${path.basename(upload)} ins Album aufgenommen`);
    return own(added);
  };

  const fix = async (pathKeys) => {
    const node = doc.getIn(pathKeys, true);
    if (node === undefined || node === null) return;
    if (isSeq(node)) {
      for (let i = 0; i < node.items.length; i++) {
        const old = String(node.items[i]?.value ?? node.items[i] ?? '');
        const neu = await resolve(old);
        if (neu !== old) {
          node.set(i, neu);
          changed = true;
          console.log(`${folder}: ${old} → ${neu}`);
        }
      }
      return;
    }
    const old = String(doc.getIn(pathKeys) ?? '');
    const neu = await resolve(old);
    if (neu !== old) {
      doc.setIn(pathKeys, neu);
      changed = true;
      console.log(`${folder}: ${old} → ${neu}`);
    }
  };
  // 4. Fotoliste mit vollem Pfad (und falls dort ein Foto ersetzt wurde: wie oben auflösen)
  const images = doc.get('images', true);
  if (isSeq(images)) {
    for (const it of images.items) {
      if (!isMap(it)) continue;
      const f = String(it.get('file') ?? '').trim();
      const neu = f ? await resolve(f) : f;
      if (neu !== f) {
        it.set('file', neu);
        changed = true;
      }
    }
  }
  await fix(['portfolio', 'vorschau']);
  await fix(['cover']);
  await fix(['portfolio', 'fotos']);

  if (changed) {
    // optimize.mjs kann inzwischen neue Fotos in die Liste geschrieben haben: frisch einlesen und Änderungen übertragen
    const latest = parseDocument(splitFrontmatter(await fs.readFile(indexPath, 'utf8')).yaml);
    for (const k of [['portfolio', 'vorschau'], ['cover'], ['portfolio', 'fotos']]) {
      const v = doc.getIn(k);
      if (v !== undefined) latest.setIn(k, doc.getIn(k, true));
    }
    const li = latest.get('images', true);
    const title = String(latest.get('title') ?? folder);
    const metaNow = (await exists(metaPath)) ? JSON.parse(await fs.readFile(metaPath, 'utf8')).images ?? {} : {};
    if (isSeq(li)) {
      li.items.forEach((it, i) => {
        if (!isMap(it)) return;
        const name = String(it.get('file')).split('/').pop();
        it.set('file', own(name));
        // neues Foto ohne Bildbeschreibung: grobe Standard-Beschreibung wie bei „Fotos hochladen“ (defaultAlt)
        if (String(it.get('alt') ?? '').trim().length < 3) {
          const m = metaNow[name] ?? {};
          it.set('alt', defaultAlt({ title, index: i + 1, width: m.width, height: m.height, location: latest.get('location'), date: latest.get('date') }));
        }
      });
    }
    await fs.writeFile(indexPath, joinFrontmatter(latest.toString({ lineWidth: 0 }), body));
  }
}

// 3. lose Uploads entfernen
for (const f of strays) {
  await fs.rm(f, { force: true });
  console.log(`Lose hochgeladenes Foto entfernt: ${path.relative(ROOT, f)}`);
}
