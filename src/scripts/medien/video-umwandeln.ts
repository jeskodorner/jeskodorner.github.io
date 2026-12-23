/** Umwandlung zu video.ts. Nur über den dynamischen Import dort laden (mediabunny ist groß). */
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  type InputAudioTrack,
  type InputVideoTrack,
  type VideoSample,
} from 'mediabunny';
import { openPlayer, stepAndEncode, type Player } from './video-bildweise';
import { VideoError, type PreparedVideo, type VideoOptions } from './video';

const MAX_FPS = 30;
/** Ton bis zu dieser Datenrate wird unverändert kopiert, darüber neu kodiert */
const COPY_AUDIO_MAX = 200_000;
const AUDIO_RATE = 128_000;
/** Reserve für MP4-Verwaltung und ungenaue Encoder */
const SAFETY = 0.92;
/** Unter dieser Bildrate (Bit/s) sieht es bei der langen Kante schlecht aus – dann kleiner rechnen */
const LADDER = [
  { edge: 1920, min: 2_500_000 },
  { edge: 1280, min: 1_200_000 },
  { edge: 960, min: 700_000 },
];
const LOWEST = LADDER[LADDER.length - 1]!.min;

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Passende Datenrate für die Bildgröße: etwa 6 Mbit/s bei 1920×1080 */
const idealRate = (w: number, h: number) => Math.max(1_200_000, Math.round(6_000_000 * ((w * h) / (1920 * 1080)) ** 0.75));

function canvas2d(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  // sRGB ohne Durchsicht: HDR-Aufnahmen (iPhone) landen so als normales SDR-Bild im Ergebnis
  const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' });
  if (!ctx) throw new VideoError('unsupported');
  return { canvas, ctx };
}

async function audioPlan(input: Input, wanted: boolean) {
  const tracks = await input.getAudioTracks();
  const none = { track: undefined as InputAudioTrack | undefined, copy: false, rate: 0, lost: false };
  if (!wanted || !tracks.length) return none;
  // iPhone-Aufnahmen haben oft zwei Tonspuren (AAC und Raumklang): die erste brauchbare nehmen
  for (const track of tracks) {
    const codec = await track.getCodec();
    if (codec === 'aac') {
      const rate = (await track.computePacketStats(200)).averageBitrate;
      if (rate <= COPY_AUDIO_MAX) return { track, copy: true, rate: Math.ceil(rate), lost: false };
    }
    const channels = Math.min(2, await track.getNumberOfChannels());
    const sampleRate = await track.getSampleRate();
    const encodable =
      (await track.canDecode()) && (await canEncodeAudio('aac', { numberOfChannels: channels, sampleRate, bitrate: AUDIO_RATE }));
    if (encodable) return { track, copy: false, rate: AUDIO_RATE, lost: false };
    // zu hohe Datenrate, aber kein AAC-Encoder: AAC trotzdem kopieren
    if (codec === 'aac') return { track, copy: true, rate: Math.ceil((await track.computePacketStats(200)).averageBitrate), lost: false };
  }
  return { ...none, lost: true };
}

export async function convert(file: Blob, options: VideoOptions): Promise<PreparedVideo> {
  const { maxEdge = 1920, maxMB = 40, audio = true, onProgress, signal } = options;
  const maxBytes = maxMB * 1_000_000;
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const aborted = () => signal?.throwIfAborted();
  let player: Player | undefined;
  try {
    aborted();
    let video: InputVideoTrack;
    let duration: number;
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new VideoError('unreadable');
      // Firefox: HEVC/HDR vom iPhone lässt sich abspielen, aber nicht direkt dekodieren
      if (!(await track.canDecode())) {
        player = await openPlayer(file);
        if (!player) throw new VideoError('unreadable');
      }
      video = track;
      duration = await track.computeDuration();
      if (!(duration > 0)) throw new VideoError('unreadable');
    } catch (cause) {
      throw cause instanceof VideoError ? cause : new VideoError('unreadable', undefined, { cause });
    }
    const sound = await audioPlan(input, audio);

    // Datenrate aus Länge und erlaubter Größe; dazu die größte Bildgröße, bei der sie noch reicht
    const budget = (maxBytes * 8 * SAFETY) / duration - sound.rate;
    const step = LADDER.find((s) => budget >= s.min);
    if (!step) throw new VideoError('tooLong', Math.floor((maxBytes * 8 * SAFETY) / (LOWEST + sound.rate)));

    const sourceW = await video.getDisplayWidth(); // schon gedreht
    const sourceH = await video.getDisplayHeight();
    const scale = Math.min(1, Math.min(maxEdge, step.edge) / Math.max(sourceW, sourceH));
    const w = even(sourceW * scale);
    const h = even(sourceH * scale);
    const fps = (await video.computePacketStats(90)).averagePacketRate;
    let bitrate = Math.round(Math.min(budget, idealRate(w, h)));
    if (!(await canEncodeVideo('avc', { width: w, height: h, bitrate }))) throw new VideoError('unsupported');

    const frame = canvas2d(w, h);
    const still = canvas2d(w, h);
    const stillAt = Math.min(1, duration / 3);

    for (let attempt = 1; ; attempt++) {
      aborted();
      let data: ArrayBuffer;
      let hasAudio: boolean;
      if (player) {
        const { video: element } = player;
        let stillTime = -Infinity;
        try {
          data = await stepAndEncode({
            player,
            track: video,
            duration,
            bitrate,
            fps: Math.min(MAX_FPS, fps),
            thin: fps > MAX_FPS + 0.5,
            canvas: frame.canvas,
            draw: (time) => {
              frame.ctx.drawImage(element, 0, 0, w, h);
              if (stillTime < stillAt) {
                stillTime = time;
                still.ctx.drawImage(frame.canvas, 0, 0);
              }
            },
            sound: { ...sound, channels: Math.min(2, (await sound.track?.getNumberOfChannels()) ?? 2) },
            onProgress,
            signal,
          });
        } catch (cause) {
          aborted();
          throw new VideoError('unreadable', undefined, { cause });
        }
        hasAudio = Boolean(sound.track);
      } else {
        const target = new BufferTarget();
        const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
        let stillTime = -Infinity;
        const conversion = await Conversion.init({
          input,
          output,
          tags: {}, // nichts übernehmen: kein Ort, keine Kamera, kein Aufnahmedatum
          showWarnings: false,
          video: async (track) =>
            track.id !== video.id
              ? { discard: true }
              : {
                  codec: 'avc',
                  width: w,
                  height: h,
                  fit: 'fill',
                  bitrate,
                  frameRate: fps > MAX_FPS + 0.5 ? MAX_FPS : undefined,
                  keyFrameInterval: 2,
                  forceTranscode: true, // Bild nie unverändert kopieren
                  allowTransformationMetadata: false, // Drehung ins Bild rechnen
                  processedWidth: w,
                  processedHeight: h,
                  process: (sample: VideoSample) => {
                    sample.draw(frame.ctx, 0, 0, w, h);
                    if (stillTime < stillAt) {
                      stillTime = sample.timestamp;
                      still.ctx.drawImage(frame.canvas, 0, 0);
                    }
                    return frame.canvas;
                  },
                },
          audio: async (track) =>
            track.id !== sound.track?.id
              ? { discard: true }
              : sound.copy
                ? { codec: 'aac' }
                : {
                    codec: 'aac',
                    bitrate: AUDIO_RATE,
                    numberOfChannels: Math.min(2, await track.getNumberOfChannels()),
                    forceTranscode: true,
                  },
        });
        if (!conversion.utilizedTracks.some((t) => t.id === video.id)) throw new VideoError('unreadable');
        hasAudio = conversion.utilizedTracks.some((t) => t.id === sound.track?.id);
        conversion.onProgress = (p) => onProgress?.(p);

        const cancel = () => void conversion.cancel();
        signal?.addEventListener('abort', cancel);
        try {
          aborted();
          await conversion.execute();
          aborted();
        } catch (cause) {
          aborted();
          throw new VideoError('unreadable', undefined, { cause });
        } finally {
          signal?.removeEventListener('abort', cancel);
        }

        data = target.buffer!;
      }
      if (data.byteLength > maxBytes) {
        // Encoder lag darüber: einmal mit passend kleinerer Datenrate
        if (attempt > 1) throw new VideoError('tooLong', Math.floor((duration * maxBytes * SAFETY) / data.byteLength));
        bitrate = Math.round(bitrate * ((maxBytes * SAFETY) / data.byteLength) * 0.95);
        continue;
      }

      // Abgeschnittene oder beschädigte Dateien nicht als halbes Video durchgehen lassen
      const result = new Input({ source: new BlobSource(new Blob([data])), formats: ALL_FORMATS });
      const made = await (await result.getPrimaryVideoTrack())?.computeDuration();
      result.dispose();
      if (!made || made < duration * 0.9 - 0.5) throw new VideoError('unreadable');

      const poster = await new Promise<Blob | null>((resolve) => still.canvas.toBlob(resolve, 'image/jpeg', 0.88));
      if (!poster) throw new VideoError('unsupported');
      onProgress?.(1);
      return {
        video: new Blob([data], { type: 'video/mp4' }),
        poster,
        w,
        h,
        duration: Math.round(made * 10) / 10,
        hasAudio,
        audioLost: sound.lost || Boolean(sound.track && !hasAudio),
      };
    }
  } finally {
    player?.close();
    input.dispose();
  }
}
