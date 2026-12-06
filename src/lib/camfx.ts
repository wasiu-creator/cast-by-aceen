// Webcam presenter background: keep, blur or replace. Runs on-device person
// segmentation (a 250 KB selfie model, GPU when available) and composites the
// presenter over the chosen background. Used by the live preview and exporters.
import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import type { Background, EditState } from './types';
import { drawBackground } from './render';

type CamOpts = EditState['webcam'];
const WORK = 512;

let segmenter: ImageSegmenter | null = null;
let loading: Promise<ImageSegmenter | null> | null = null;
let failed = false;
let tick = 0;

const base = () => new URL('.', document.baseURI).href.replace(/\/$/, '');

export function camFxActive(w: CamOpts) { return !!w.bgMode && w.bgMode !== 'original'; }

export async function ensureSegmenter(): Promise<ImageSegmenter | null> {
  if (segmenter || failed) return segmenter;
  if (!loading) {
    loading = (async () => {
      const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks(`${base()}/mediapipe`);
      const make = (delegate: 'GPU' | 'CPU') => ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${base()}/models/selfie_segmenter.tflite`, delegate },
        runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true,
      });
      try { segmenter = await make('GPU'); } catch { segmenter = await make('CPU'); }
      return segmenter;
    })().catch((e) => { console.warn('Person segmentation unavailable', e); failed = true; return null; });
  }
  return loading;
}

const images = new Map<string, HTMLImageElement>();
function bgImage(bg: Background | undefined): HTMLImageElement | null {
  if (bg?.kind !== 'image' || !bg.image) return null;
  let img = images.get(bg.image);
  if (!img) { img = new Image(); img.src = bg.image; images.set(bg.image, img); }
  return img.complete && img.naturalWidth ? img : null;
}

/** Call before exporting: loads the model and any background image. */
export async function prepareCamFx(edits: EditState) {
  if (!edits.webcam.show || !camFxActive(edits.webcam)) return;
  await ensureSegmenter();
  const img = edits.webcam.bg?.kind === 'image' && edits.webcam.bg.image ? (images.get(edits.webcam.bg.image) ?? (() => { const i = new Image(); i.src = edits.webcam.bg!.image!; images.set(edits.webcam.bg!.image!, i); return i; })()) : null;
  if (img && !img.complete) await new Promise((r) => { img.onload = r; img.onerror = r; });
}

let canvases: { work: HTMLCanvasElement; mask: HTMLCanvasElement; person: HTMLCanvasElement; out: HTMLCanvasElement } | null = null;
const mk = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
let last: { key: unknown; cfg: string } | null = null;

/**
 * Returns a square, processed webcam frame, or null to draw the raw frame.
 * `key` identifies the source frame so repeated draws of a paused frame are cached.
 */
export function applyCamFx(img: CanvasImageSource, w: number, h: number, opts: CamOpts, key?: unknown): { img: HTMLCanvasElement; w: number; h: number } | null {
  if (!camFxActive(opts) || !segmenter) { if (camFxActive(opts)) void ensureSegmenter(); return null; }
  canvases ??= { work: mk(WORK, WORK), mask: mk(1, 1), person: mk(WORK, WORK), out: mk(WORK, WORK) };
  const { work, mask, person, out } = canvases;
  const cfg = JSON.stringify([opts.bgMode, opts.bgBlur, opts.bg?.kind, opts.bg?.colors, opts.bg?.angle, opts.bg?.image?.length]);
  if (key !== undefined && last && last.key === key && last.cfg === cfg) return { img: out, w: WORK, h: WORK };

  // Centre-square crop of the camera frame, the shape every bubble uses.
  const side = Math.min(w, h);
  const wc = work.getContext('2d')!;
  wc.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, WORK, WORK);

  let ok = false;
  try {
    segmenter.segmentForVideo(work, ++tick, (res) => {
      const m = res.confidenceMasks?.[0];
      if (!m) return;
      const data = m.getAsFloat32Array();
      if (mask.width !== m.width || mask.height !== m.height) { mask.width = m.width; mask.height = m.height; }
      const mc = mask.getContext('2d')!;
      const id = mc.createImageData(m.width, m.height);
      for (let i = 0; i < data.length; i++) {
        const v = Math.min(1, Math.max(0, (data[i] - 0.25) / 0.5));   // soft threshold
        id.data[i * 4 + 3] = v * v * (3 - 2 * v) * 255;                 // smoothstep alpha
      }
      mc.putImageData(id, 0, 0);
      ok = true;
    });
  } catch (e) { console.warn('Segmentation failed for a frame', e); }
  if (!ok) return null;

  const pc = person.getContext('2d')!;
  pc.globalCompositeOperation = 'source-over';
  pc.clearRect(0, 0, WORK, WORK);
  pc.drawImage(work, 0, 0);
  pc.globalCompositeOperation = 'destination-in';
  pc.imageSmoothingEnabled = true;
  pc.filter = 'blur(1.5px)';
  pc.drawImage(mask, 0, 0, WORK, WORK);
  pc.filter = 'none';
  pc.globalCompositeOperation = 'source-over';

  const oc = out.getContext('2d')!;
  oc.save();
  if (opts.bgMode === 'blur') {
    oc.filter = `blur(${Math.round(4 + (opts.bgBlur ?? 0.6) * 22)}px)`;
    oc.drawImage(work, -24, -24, WORK + 48, WORK + 48);
    oc.filter = 'none';
  } else {
    const bg = opts.bg ?? { kind: 'gradient', colors: ['#00595F', '#004C52', '#002E32'], angle: 135, glow: true };
    drawBackground(oc, WORK, WORK, bg, bgImage(bg));
    if (bg.kind === 'image' && opts.bgBlur) { oc.filter = `blur(${Math.round(opts.bgBlur * 12)}px)`; oc.drawImage(out, 0, 0); oc.filter = 'none'; }
  }
  oc.restore();
  oc.drawImage(person, 0, 0);
  last = { key, cfg };
  return { img: out, w: WORK, h: WORK };
}
