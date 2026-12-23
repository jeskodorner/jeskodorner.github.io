/**
 * Videos vom Handy im Browser verkleinern (ohne Server). Gemeinsam für alle Bereiche, die Videos annehmen.
 * Ergebnis: MP4 (H.264, Ton als AAC, Verzeichnis vorn) und ein Standbild als JPEG. Ort/GPS und andere Metadaten werden
 * nicht übernommen, und die Originaldatei kommt nie als Ergebnis zurück: Klappt etwas nicht, gibt es einen VideoError.
 *
 * Die eigentliche Arbeit (WebCodecs mit der Bibliothek mediabunny) wird erst beim ersten Video nachgeladen.
 */

export interface VideoOptions {
  /** lange Kante höchstens (Pixel) */
  maxEdge?: number;
  /** Ergebnis höchstens so groß (Millionen Bytes); GitHub warnt ab 50 MB */
  maxMB?: number;
  /** false = ohne Ton */
  audio?: boolean;
  /** 0 bis 1 */
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

export interface PreparedVideo {
  video: Blob;
  poster: Blob;
  w: number;
  h: number;
  /** Sekunden */
  duration: number;
  hasAudio: boolean;
  /** Das Original hatte Ton, er ließ sich aber nicht übernehmen */
  audioLost: boolean;
}

/**
 * unsupported: Dieser Browser kann keine Videos umwandeln · unreadable: Datei bzw. Codec nicht lesbar ·
 * tooLong: passt nicht unter maxMB (maxSeconds = ungefähr mögliche Länge) · abgebrochen wird mit „AbortError“.
 */
export class VideoError extends Error {
  constructor(
    readonly code: 'unsupported' | 'unreadable' | 'tooLong',
    readonly maxSeconds?: number,
    options?: ErrorOptions,
  ) {
    super(code, options);
  }
}

export const isVideoFile = (file: File) => file.type.startsWith('video/') || /\.(mov|mp4|m4v|webm)$/i.test(file.name);

export async function prepareVideo(file: Blob, options: VideoOptions = {}): Promise<PreparedVideo> {
  if (!('VideoEncoder' in globalThis && 'VideoDecoder' in globalThis)) throw new VideoError('unsupported');
  const { convert } = await import('./video-umwandeln');
  return convert(file, options);
}
