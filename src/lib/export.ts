// Exporters: MP4 (H.264 + AAC via WebCodecs/mediabunny) and animated GIF (gifenc).
import {
  AudioSampleSink, AudioSampleSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH,
  VideoSampleSink, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type InputVideoTrack, type VideoSample,
} from 'mediabunny';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { RecordingProject } from './types';
import { type Derived, outputSize, renderFrame } from './render';
import { openInput } from './media';
import { safeCamOffset } from './util';
import { prepareCamFx } from './camfx';

let aacRegistered = false;

export interface ExportOptions {
  format: 'mp4' | 'gif';
  short: number;      // 720 | 1080 | 2160 (MP4)
  fps: number;        // 30 | 60 (MP4)
  gifFps: number;
  gifWidth: number;
  signal?: AbortSignal;
  onProgress?: (p: number, label: string) => void;
}

export interface ExportResult { blob: Blob; ext: string; width: number; height: number; note?: string }

class Aborted extends Error { constructor() { super('Export cancelled'); } }

/**
 * Sequential webcam reader: decodes the webcam track front-to-back once and hands out the
 * latest frame at or before each requested time. Timestamps are mapped from screen time with
 * the (sanitized) start offset, and rescaled if the webcam track's length clearly disagrees
 * with the screen's, so a bad clock can never pin the bubble to a single frame.
 */
class CamReader {
  private it: AsyncGenerator<VideoSample, void, unknown>;
  private cur: VideoFrame | null = null;
  private next: VideoSample | null = null;
  private done = false;
  constructor(track: InputVideoTrack, private first: number, private offset: number, private scale: number, from: number) {
    this.it = new VideoSampleSink(track).samples(Math.max(first, first + (from - offset) * scale - 0.5));
  }
  private async pull() {
    if (this.done) return null;
    const r = await this.it.next();
    if (r.done) { this.done = true; return null; }
    return r.value;
  }
  async at(t: number): Promise<VideoFrame | null> {
    const ct = this.first + Math.max(0, t - this.offset) * this.scale;
    for (;;) {
      if (!this.next) this.next = await this.pull();
      if (!this.next) break;
      if (this.cur && this.next.timestamp > ct + 1e-4) break;
      this.cur?.close();
      this.cur = this.next.toVideoFrame();
      this.next.close();
      this.next = null;
    }
    return this.cur;
  }
  async close() {
    this.cur?.close(); this.next?.close();
    await this.it.return?.(undefined);
  }
}

async function render(
  project: RecordingProject, screen: Blob, cam: Blob | null, derived: Derived, canvas: HTMLCanvasElement, fps: number,
  opts: ExportOptions, onFrame: (ctx: CanvasRenderingContext2D, i: number, n: number) => Promise<void>,
) {
  const input = openInput(screen);
  const camInput = cam && project.edits.webcam.show ? openInput(cam) : null;
  let camReader: CamReader | null = null;
  try {
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) throw new Error('The recording has no video track.');
    if (!(await vt.canDecode())) throw new Error('This browser cannot decode the recording.');
    const [t0, t1] = project.edits.trim;
    const ct = camInput ? await camInput.getPrimaryVideoTrack() : null;
    if (ct && (await ct.canDecode())) {
      const first = await ct.getFirstTimestamp();
      const camSpan = (await camInput!.computeDuration()) - first;
      const offset = safeCamOffset(project.webcamOffset);
      const expected = Math.max(0.1, project.duration - offset);
      const ratio = camSpan / expected;
      const scale = ratio > 0.2 && (ratio < 0.8 || ratio > 1.25) ? ratio : 1;
      if (scale !== 1) console.warn(`Webcam track is ${camSpan.toFixed(2)}s for ${expected.toFixed(2)}s of screen; rescaling ×${scale.toFixed(3)}`);
      camReader = new CamReader(ct, first, offset, scale, t0);
    }
    const n = Math.max(1, Math.floor((t1 - t0) * fps));
    const ts = Array.from({ length: n }, (_, i) => t0 + i / fps);
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: opts.format === 'gif' })!;
    await prepareCamFx(project.edits);
    let lastScreen: VideoFrame | null = null;
    let i = 0;
    for await (const sample of new VideoSampleSink(vt).samplesAtTimestamps(ts)) {
      if (opts.signal?.aborted) { sample?.close(); throw new Aborted(); }
      if (sample) { lastScreen?.close(); lastScreen = sample.toVideoFrame(); sample.close(); }
      const camFrame = camReader ? await camReader.at(ts[i]) : null;
      if (lastScreen) {
        renderFrame(ctx, W, H, project.edits, derived, {
          screen: lastScreen, srcW: lastScreen.displayWidth, srcH: lastScreen.displayHeight,
          cam: camFrame ? { img: camFrame, w: camFrame.displayWidth, h: camFrame.displayHeight, key: camFrame.timestamp } : null,
        }, ts[i]);
        await onFrame(ctx, i, n);
      }
      i++;
    }
    lastScreen?.close();
    return n;
  } finally { await camReader?.close(); input.dispose?.(); camInput?.dispose?.(); }
}

export async function exportMp4(project: RecordingProject, screen: Blob, cam: Blob | null, derived: Derived, opts: ExportOptions): Promise<ExportResult> {
  const { w: W, h: H } = outputSize(project.edits, project.width, project.height, opts.short);
  let container: 'mp4' | 'webm' = 'mp4';
  let vcodec: 'avc' | 'vp9' | 'vp8' = 'avc';
  let note: string | undefined;
  if (!(await canEncodeVideo('avc', { width: W, height: H }))) {
    container = 'webm';
    vcodec = (await canEncodeVideo('vp9', { width: W, height: H })) ? 'vp9' : 'vp8';
    note = 'No H.264 encoder is available here, so Cast exported WebM instead.';
  }
  let acodec: 'aac' | 'opus' = container === 'mp4' ? 'aac' : 'opus';
  if (acodec === 'aac' && !(await canEncodeAudio('aac'))) {
    if (!aacRegistered) { (await import('@mediabunny/aac-encoder')).registerAacEncoder(); aacRegistered = true; }
  }

  const output = new Output({
    format: container === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const vsrc = new CanvasSource(canvas, { codec: vcodec, bitrate: QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(vsrc, { frameRate: opts.fps });

  const input = openInput(screen);
  const at = project.hasAudio ? await input.getPrimaryAudioTrack() : null;
  let asrc: AudioSampleSource | null = null;
  if (at && (await at.canDecode())) {
    if (!(await canEncodeAudio(acodec))) acodec = acodec === 'aac' ? 'opus' : 'aac';
    asrc = new AudioSampleSource({ codec: acodec, bitrate: 160_000 });
    output.addAudioTrack(asrc);
  }
  await output.start();
  const [t0, t1] = project.edits.trim;

  const audioJob = (async () => {
    if (!asrc || !at) return;
    for await (const s of new AudioSampleSink(at).samples(t0, t1)) {
      if (opts.signal?.aborted) { s.close(); return; }
      if (s.timestamp < t0 - 0.0005) { s.close(); continue; }
      s.setTimestamp(s.timestamp - t0);
      await asrc.add(s);
      s.close();
    }
    asrc.close();
  })();

  try {
    await render(project, screen, cam, derived, canvas, opts.fps, opts, async (_ctx, i, n) => {
      await vsrc.add(i / opts.fps, 1 / opts.fps);
      if (i % 5 === 0) opts.onProgress?.(i / n, `Encoding frame ${i + 1} of ${n}`);
    });
    vsrc.close();
    await audioJob;
    opts.onProgress?.(1, 'Finalizing');
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally { input.dispose?.(); }
  const buf = output.target.buffer!;
  return { blob: new Blob([buf], { type: container === 'mp4' ? 'video/mp4' : 'video/webm' }), ext: container, width: W, height: H, note };
}

export async function exportGif(project: RecordingProject, screen: Blob, cam: Blob | null, derived: Derived, opts: ExportOptions): Promise<ExportResult> {
  const full = outputSize(project.edits, project.width, project.height, 1080);
  const W = Math.round(Math.min(opts.gifWidth, full.w) / 2) * 2;
  const H = Math.round((W * full.h) / full.w / 2) * 2;
  const gif = GIFEncoder();
  const delay = Math.round(1000 / opts.gifFps);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  await render(project, screen, cam, derived, canvas, opts.gifFps, opts, async (ctx, i, n) => {
    const { data } = ctx.getImageData(0, 0, W, H);
    const palette = quantize(data, 256, { format: 'rgb565' });
    const index = applyPalette(data, palette, 'rgb565');
    gif.writeFrame(index, W, H, { palette, delay });
    opts.onProgress?.(i / n, `Building GIF frame ${i + 1} of ${n}`);
    if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  });
  gif.finish();
  return { blob: new Blob([gif.bytes() as BlobPart], { type: 'image/gif' }), ext: 'gif', width: W, height: H };
}
