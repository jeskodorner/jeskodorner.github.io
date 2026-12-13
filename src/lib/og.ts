/**
 * Vorschaukarten fürs Teilen (WhatsApp, iMessage, Instagram, …): 1200 × 630 px, beim Bauen erzeugt
 * (Route src/pages/og/[...card].jpg.ts, Datei z. B. /og/album/hilda-setcard.jpg).
 *
 * Seit 12.12.2026 im dunklen Schema der Website („Nacht“): links ein fast schwarzes Feld mit „JESKO / DORNER“ oben
 * (warmes Off-White) und dem Seitentitel unten (Zinnober), beides in Climate Crisis wie auf der Website; rechts das Foto,
 * zugeschnitten auf seinen Bildschwerpunkt (Feld `focus`). Seiten ohne Foto (Kontakt, Impressum, Datenschutz, HQ-Album):
 * das ganze Feld dunkel, Name groß. Vorher: Dark Blue / White Chocolate mit Migha Black und Melodrama (Git-Stand 2d96b69).
 *
 * Die Schrift wird als Form (Pfad) eingesetzt – so braucht der Bildbau keine installierten Schriften. Climate Crisis liegt nur
 * als variable .woff2 vor; gelesen wird sie mit fontkitten (kommt mit Astro mit, fontace → fontkitten). Die variable Achse
 * („Schmelzen“, YEAR) lässt sich damit bei .woff2 nicht einstellen, darum steht auf den Karten die scharfe Grundform (1979).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ImageMetadata } from 'astro';
import sharp, { type OverlayOptions } from 'sharp';
import { create, type Font as KFont } from 'fontkitten';
import { site } from '../config/site';

export const OG_W = 1200;
export const OG_H = 630;
const BG = '#141312'; // Seitenfarbe „Nacht“ (tokens.css --wall)
const INK = '#f1ebe1'; // Schrift (--ink)
const ACCENT = '#ef5a2c'; // Zinnober
/** Breite des blauen Felds (Rest: Foto) */
const PANEL_W = 456;
const PAD = 52;

export interface CardPhoto {
  src: ImageMetadata;
  /** Bildschwerpunkt wie CSS object-position, z. B. "50% 30%" */
  focus?: string;
}
export interface Card {
  /** Pfad unter /og/ ohne Endung, z. B. "album/hilda-setcard" */
  key: string;
  /** Text unten im blauen Feld */
  title: string;
  photo?: CardPhoto;
}

/** Adresse der Karte (für og:image) */
export const cardImage = (key: string, alt?: string) => ({ url: `/og/${key}.jpg`, width: OG_W, height: OG_H, alt });

// ---------- Schrift (Climate Crisis) ----------
let font: KFont | undefined;
const getFont = (): KFont =>
  (font ??= create(fs.readFileSync(path.join(process.cwd(), 'src/assets/fonts/climate-crisis-latin-variable.woff2'))) as KFont);
/** Laufweite: leicht enger als normal, aber mit sichtbarer Fuge (bei −0,03 entstehen Haarspalten, bei −0,045 fließen die Buchstaben ineinander) */
const TRACK = -0.015;
const capHeight = () => getFont().capHeight / getFont().unitsPerEm;

type Cmd = { command: string; args: number[] };
const OPS: Record<string, string> = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' };
/** Eine Zeile als SVG-Pfad; Grundlinie bei y */
function line(text: string, x: number, y: number, size: number) {
  const f = getFont();
  const s = size / f.unitsPerEm;
  const n = (v: number) => v.toFixed(1);
  let pen = x;
  let d = '';
  for (const g of f.glyphsForString(text)) {
    for (const c of g.path.commands as Cmd[]) {
      const pts: string[] = [];
      for (let i = 0; i < c.args.length; i += 2) pts.push(`${n(pen + c.args[i]! * s)} ${n(y - c.args[i + 1]! * s)}`);
      d += (OPS[c.command] ?? '') + pts.join(' ');
    }
    pen += g.advanceWidth * s + TRACK * size;
  }
  return d;
}
function width(text: string, size: number) {
  const f = getFont();
  const gs = f.glyphsForString(text);
  return gs.reduce((a, g) => a + (g.advanceWidth * size) / f.unitsPerEm, 0) + TRACK * size * Math.max(0, gs.length - 1);
}

/** Titel in Zeilen umbrechen; ein Gedankenstrich bleibt beim Wort davor (wie tidyTitle) */
function wrap(text: string, size: number, max: number) {
  const words = text.replace(/ ([–—]) /g, ' $1 ').split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && width(next.replace(/ /g, ' '), size) > max) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.map((l) => l.replace(/ /g, ' '));
}

/** Größte Schrift (zwischen min und max), bei der der Titel in höchstens 3 Zeilen passt und kein Wort übersteht */
function fitTitle(text: string, maxW: number, maxSize: number, minSize: number) {
  for (let size = maxSize; size >= minSize; size -= 2) {
    const lines = wrap(text, size, maxW);
    if (lines.length <= 3 && lines.every((l) => width(l, size) <= maxW)) return { size, lines };
  }
  return { size: minSize, lines: wrap(text, minSize, maxW).slice(0, 4) };
}

// ---------- Foto ----------
/** Datei zu einem importierten Bild (beim Bauen: fsPath; im Entwicklungsserver: aus der /@fs/-Adresse) */
function filePath(src: ImageMetadata): string {
  const fsPath = (src as ImageMetadata & { fsPath?: string }).fsPath;
  if (fsPath) return fsPath;
  const m = decodeURIComponent(src.src).match(/\/@fs(\/[^?]+)/);
  if (m) return m[1]!;
  return path.join(process.cwd(), src.src.split('?')[0]!);
}

async function photoPart(photo: CardPhoto, w: number, h: number) {
  const { src } = photo;
  const portrait = src.height > src.width;
  // Ohne eigenen Schwerpunkt: bei Hochformaten etwas über der Mitte (Gesichter sitzen meist im oberen Drittel)
  const [fx = 50, fy = portrait ? 32 : 50] = (photo.focus && photo.focus !== '50% 50%' ? photo.focus : '')
    .split(/\s+/)
    .filter(Boolean)
    .map((v) => parseFloat(v));
  const scale = Math.max(w / src.width, h / src.height);
  const sw = Math.round(src.width * scale);
  const sh = Math.round(src.height * scale);
  const left = Math.round(((sw - w) * fx) / 100);
  const top = Math.round(((sh - h) * fy) / 100);
  return sharp(filePath(src))
    .rotate()
    .resize(sw, sh)
    .extract({ left: Math.min(left, sw - w), top: Math.min(top, sh - h), width: w, height: h })
    .toBuffer();
}

// ---------- Karte ----------
export async function renderCard(card: Card): Promise<Buffer> {
  const [first = site.name, ...rest] = site.name.toUpperCase().split(' ');
  const second = rest.join(' ');
  const withPhoto = Boolean(card.photo);
  const panelW = withPhoto ? PANEL_W : OG_W;
  const pad = withPhoto ? PAD : 64;
  const inner = panelW - 2 * pad;

  // Name oben, zweizeilig, so groß, dass die längere Zeile genau die Feldbreite füllt (ohne Foto höchstens 190 px)
  const nameSize = Math.min(withPhoto ? 200 : 190, inner / Math.max(width(first, 1), width(second, 1)));
  const nameCap = capHeight() * nameSize;
  const nameLead = nameSize * 0.9;
  const nameTop = pad + nameCap;
  const nameD = line(first, pad, nameTop, nameSize) + line(second, pad, nameTop + nameLead, nameSize);

  // Titel unten (Zinnober), Grundlinie der letzten Zeile über dem unteren Rand; darunter Platz für Unterlängen
  const { size: ts, lines } = fitTitle(card.title.replace(/\s+/g, ' ').trim(), inner, withPhoto ? 60 : 84, 26);
  const tLead = ts * 0.92;
  const lastBase = OG_H - pad - ts * 0.24;
  const titleD = lines.map((l, i) => line(l, pad, lastBase - (lines.length - 1 - i) * tLead, ts)).join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${panelW}" height="${OG_H}">
<rect width="100%" height="100%" fill="${BG}"/>
<path d="${nameD}" fill="${INK}"/>
<path d="${titleD}" fill="${ACCENT}"/>
</svg>`;
  const panel = await sharp(Buffer.from(svg)).png().toBuffer();

  const base = sharp({ create: { width: OG_W, height: OG_H, channels: 3, background: BG } });
  const layers: OverlayOptions[] = [{ input: panel, left: 0, top: 0 }];
  if (card.photo) layers.push({ input: await photoPart(card.photo, OG_W - PANEL_W, OG_H), left: PANEL_W, top: 0 });
  return base.composite(layers).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
}
