/**
 * Fotos vor dem Hochladen im Browser verkleinern (Werte aus photos.config.json). Durch das Neuzeichnen verschwinden EXIF und
 * GPS; die Originaldatei wird nie hochgeladen.
 */
import config from '../../../photos.config.json';

const THUMB_EDGE = 800;

export interface Prepared {
  full: Blob;
  thumb: Blob;
  w: number;
  h: number;
}

function draw(source: ImageBitmap | HTMLCanvasElement, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Kein Zeichenfeld');
  ctx.fillStyle = '#fff'; // durchsichtige PNG-Flächen
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const jpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b && b.type === 'image/jpeg' ? resolve(b) : reject(new Error('Kein JPEG'))), 'image/jpeg', quality / 100),
  );

export async function prepare(file: File): Promise<Prepared> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  let large: HTMLCanvasElement | undefined;
  let small: HTMLCanvasElement | undefined;
  try {
    large = draw(bitmap, config.maxEdge);
    small = draw(large, THUMB_EDGE);
    let quality = config.jpegQuality;
    let full = await jpeg(large, quality);
    while (full.size / 1024 > config.targetMaxKB && quality - 4 >= config.minJpegQuality) {
      quality -= 4;
      full = await jpeg(large, quality);
    }
    return { full, thumb: await jpeg(small, config.jpegQuality), w: large.width, h: large.height };
  } finally {
    bitmap.close();
    // Speicher am Handy sofort freigeben
    for (const c of [large, small]) if (c) c.width = c.height = 0;
  }
}
