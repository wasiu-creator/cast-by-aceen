// Media I/O on top of mediabunny (WebCodecs): probing, remuxing, motion detection.
import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, VideoSampleSink, WebMOutputFormat,
} from 'mediabunny';
import type { NRect } from './types';

export function openInput(blob: Blob) {
  return new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
}

export async function probe(blob: Blob) {
  const input = openInput(blob);
  try {
    const vt = await input.getPrimaryVideoTrack();
    const at = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    return {
      duration,
      width: vt?.displayWidth ?? 0,
      height: vt?.displayHeight ?? 0,
      hasAudio: !!at,
      videoCodec: vt?.codec ?? null,
    };
  } finally { input.dispose?.(); }
}

/** MediaRecorder output lacks a duration and seek index; a packet-copy remux fixes both. */
export async function remux(blob: Blob): Promise<Blob> {
  const isMp4 = blob.type.includes('mp4');
  try {
    const input = openInput(blob);
    const output = new Output({
      format: isMp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
      target: new BufferTarget(),
    });
    const conv = await Conversion.init({ input, output });
    if (!conv.isValid) return blob;
    await conv.execute();
    const buf = output.target.buffer;
    return buf ? new Blob([buf], { type: isMp4 ? 'video/mp4' : 'video/webm' }) : blob;
  } catch (err) {
    console.warn('Remux failed, keeping the original recording', err);
    return blob;
  }
}

/** First-frame thumbnail of a video blob. */
export async function videoThumb(blob: Blob, max = 360): Promise<string | undefined> {
  const input = openInput(blob);
  try {
    const vt = await input.getPrimaryVideoTrack();
    if (!vt || !(await vt.canDecode())) return undefined;
    const sink = new VideoSampleSink(vt);
    const start = await vt.getFirstTimestamp();
    const sample = await sink.getSample(start + 0.3);
    if (!sample) return undefined;
    const s = Math.min(1, max / Math.max(sample.displayWidth, sample.displayHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(sample.displayWidth * s); c.height = Math.round(sample.displayHeight * s);
    sample.draw(c.getContext('2d')!, 0, 0, c.width, c.height);
    sample.close();
    return c.toDataURL('image/jpeg', 0.75);
  } catch { return undefined; } finally { input.dispose?.(); }
}

/**
 * Smart detect: with no click telemetry, find moments where a small part of
 * the screen changes (menus opening, buttons reacting, fields filling in) and
 * treat them as points of interest for auto-zoom.
 */
export async function detectActivity(
  blob: Blob, crop: NRect, onProgress?: (p: number) => void, signal?: AbortSignal,
): Promise<{ t: number; x: number; y: number }[]> {
  const input = openInput(blob);
  try {
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) return [];
    const duration = await input.computeDuration();
    const step = 0.25;
    const W = 192, H = Math.max(2, Math.round(W * (crop.h * vt.displayHeight) / (crop.w * vt.displayWidth)));
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const ts: number[] = [];
    for (let t = 0; t < duration; t += step) ts.push(t);
    const sink = new VideoSampleSink(vt);
    let prev: Uint8ClampedArray | null = null;
    const out: { t: number; x: number; y: number }[] = [];
    let i = 0;
    for await (const sample of sink.samplesAtTimestamps(ts)) {
      if (signal?.aborted) { sample?.close(); break; }
      const t = ts[i++];
      onProgress?.(i / ts.length);
      if (!sample) continue;
      sample.draw(ctx, crop.x * sample.displayWidth, crop.y * sample.displayHeight, crop.w * sample.displayWidth, crop.h * sample.displayHeight, 0, 0, W, H);
      sample.close();
      const cur = ctx.getImageData(0, 0, W, H).data;
      const gray = new Uint8ClampedArray(W * H);
      for (let p = 0, q = 0; p < cur.length; p += 4, q++) gray[q] = (cur[p] * 77 + cur[p + 1] * 150 + cur[p + 2] * 29) >> 8;
      if (prev) {
        let n = 0, sx = 0, sy = 0, minX = W, minY = H, maxX = 0, maxY = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const q = y * W + x;
          if (Math.abs(gray[q] - prev[q]) > 26) {
            n++; sx += x; sy += y;
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
        const frac = n / (W * H);
        const boxFrac = n ? ((maxX - minX + 1) * (maxY - minY + 1)) / (W * H) : 0;
        // Local change: not noise, not a full-page change or scroll.
        if (t > 0.5 && frac > 0.0015 && frac < 0.22 && boxFrac < 0.45) {
          const x = crop.x + (sx / n / W) * crop.w, y = crop.y + (sy / n / H) * crop.h;
          const last = out[out.length - 1];
          if (!last || t - last.t > 1.2 || Math.hypot(last.x - x, last.y - y) > 0.2) out.push({ t: Math.max(0, t - step), x, y });
        }
      }
      prev = gray;
    }
    return out;
  } finally { input.dispose?.(); }
}
