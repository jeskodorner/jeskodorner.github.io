/**
 * Umweg für Videos, die der Browser abspielen, aber nicht über WebCodecs dekodieren kann (seit 23.12.2026: Firefox mit
 * iPhone-Videos in HEVC/HDR). Ein unsichtbares Video springt von Bild zu Bild, jedes wird neu kodiert; der Ton kommt direkt
 * aus der Datei. Dauert etwa doppelt so lange wie das Video. (Abspielen mit requestVideoFrameCallback wäre schneller,
 * Firefox meldet dabei aber etwa jedes sechste Bild nicht – es ruckelt.)
 */
import {
  AudioSampleSink,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Mp4OutputFormat,
  Output,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny';

export interface Player {
  video: HTMLVideoElement;
  close: () => void;
}

/** Video zum Abspielen öffnen; undefined = kann der Browser auch nicht */
export async function openPlayer(file: Blob): Promise<Player | undefined> {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.setAttribute('aria-hidden', 'true');
  video.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:.01;pointer-events:none';
  const close = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  };
  const ok = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 20_000);
    const done = (v: boolean) => (clearTimeout(timer), resolve(v));
    video.onloadeddata = () => done(video.videoWidth > 0);
    video.onerror = () => done(false);
    video.src = url;
    document.body.append(video);
  });
  if (ok) return { video, close };
  close();
}

interface Job {
  player: Player;
  track: InputVideoTrack;
  duration: number;
  bitrate: number;
  fps: number;
  canvas: HTMLCanvasElement;
  /** schnellere Aufnahme (60 Bilder/s) auf fps ausdünnen */
  thin: boolean;
  /** aktuelles Bild auf die Fläche zeichnen */
  draw: (time: number) => void;
  sound: { track?: InputAudioTrack; copy: boolean; rate: number; channels: number };
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

export async function stepAndEncode(job: Job): Promise<ArrayBuffer> {
  const { track, copy } = job.sound;
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const pictures = new CanvasSource(job.canvas, { codec: 'avc', bitrate: job.bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(pictures);
  const copied = track && copy ? new EncodedAudioPacketSource('aac') : undefined;
  const encoded = track && !copy ? new AudioSampleSource({ codec: 'aac', bitrate: job.sound.rate, transform: { numberOfChannels: job.sound.channels } }) : undefined;
  if (copied ?? encoded) output.addAudioTrack((copied ?? encoded)!);
  try {
    await output.start();
    await takePictures(job, pictures);
    if (track && copied) {
      const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
      for await (const packet of new EncodedPacketSink(track).packets()) {
        job.signal?.throwIfAborted();
        if (packet.timestamp >= 0) await copied.add(packet, { decoderConfig });
      }
    }
    if (track && encoded) {
      for await (const sample of new AudioSampleSink(track).samples(0)) {
        job.signal?.throwIfAborted();
        await encoded.add(sample);
        sample.close();
      }
    }
    await output.finalize();
    return target.buffer!;
  } catch (err) {
    await output.cancel().catch(() => {});
    throw err;
  }
}

/** Zum Bild springen und warten, bis es da ist */
function seek(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = (err?: unknown) => {
      clearTimeout(timer);
      video.onseeked = video.onerror = null;
      signal?.removeEventListener('abort', stop);
      if (err === undefined) resolve();
      else reject(err);
    };
    const stop = () => finish(signal!.reason);
    const timer = setTimeout(() => finish(new Error('Bild kommt nicht')), 30_000);
    signal?.addEventListener('abort', stop);
    video.onseeked = () => finish();
    video.onerror = () => finish(video.error ?? new Error('Video'));
    video.currentTime = time;
  });
}

async function takePictures(job: Job, pictures: CanvasSource) {
  const { video } = job.player;
  const all: number[] = [];
  for await (const packet of new EncodedPacketSink(job.track).packets(undefined, undefined, { metadataOnly: true })) {
    if (packet.timestamp >= 0) all.push(packet.timestamp);
  }
  all.sort((a, b) => a - b);
  const step = 1 / job.fps;
  let due = -Infinity;
  for (const [i, time] of all.entries()) {
    if (job.thin && time < due - step * 0.25) continue;
    due = Math.max(due + step, time + step * 0.5);
    job.signal?.throwIfAborted();
    // Mitte des Bildes: genau auf der Grenze käme je nach Rundung das vorige
    await seek(video, time + Math.min(step, (all[i + 1] ?? time + step) - time) / 2, job.signal);
    job.draw(time);
    await pictures.add(time, step);
    job.onProgress?.(Math.min(0.99, time / job.duration));
  }
}
