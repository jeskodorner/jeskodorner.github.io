#!/usr/bin/env node
/**
 * node scripts/familie.mjs einrichten
 *
 * Einmalig: erzeugt den Schlüssel für den Familienbereich (/familie/), legt den leeren verschlüsselten Index an
 * (public/familie-daten/index.bin) und schreibt beide Links nach „Familien-Links.local.txt“ (nicht im Repo).
 * Überschreibt nie etwas. Der Schlüssel erscheint nicht im Terminal.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyString, importKey, encryptIndex, DATA_DIR } from '../src/lib/familie-krypto.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LINKS = path.join(ROOT, 'Familien-Links.local.txt');
const INDEX = path.join(ROOT, 'public', DATA_DIR, 'index.bin');
const PAGE = 'https://jeskodorner.de/familie/';

const exists = (file) =>
  fs.access(file).then(
    () => true,
    () => false,
  );

if (process.argv[2] !== 'einrichten') {
  console.log('Aufruf: node scripts/familie.mjs einrichten');
  process.exit(1);
}

for (const file of [LINKS, INDEX]) {
  if (await exists(file)) {
    console.error(`Abgebrochen: ${path.relative(ROOT, file)} gibt es schon. Es wird nichts überschrieben.`);
    process.exit(1);
  }
}

const key = generateKeyString();
const sealed = await encryptIndex(await importKey(key), { v: 1, posts: [] });
await fs.mkdir(path.dirname(INDEX), { recursive: true });
await fs.writeFile(
  LINKS,
  `Familienbereich – diese Datei sicher aufbewahren (ohne den Link lassen sich die Fotos nicht mehr öffnen).

Für die Familie (nur ansehen):
${PAGE}#${key}

Für Jesko (Fotos hochladen):
${PAGE}#${key}/neu
`,
  { flag: 'wx', mode: 0o600 },
);
await fs.writeFile(INDEX, sealed, { flag: 'wx' });

console.log('Fertig. Die Links stehen in „Familien-Links.local.txt“ im Projektordner.');
