// The compositor shared by the live preview and every exporter.
import type { Aspect, Background, EditState, NRect } from './types';
import { applyCamFx } from './camfx';
import { BRAND } from './brand';
import { type CursorTrack, type KeyBadge, type ZoomTrack, cursorAt, zoomWindow } from './motion';
import { clamp, easeOutCubic } from './util';

export interface Derived {
  zoom: ZoomTrack | null;
  cursor: CursorTrack | null;
  clicks: { t: number; x: number; y: number }[];
  keys: KeyBadge[];
  bgImage: CanvasImageSource | null;
}

export interface FrameSources {
  screen: CanvasImageSource;
  srcW: number;
  srcH: number;
  cam?: { img: CanvasImageSource; w: number; h: number; key?: unknown } | null;
}

const ASPECTS: Record<Exclude<Aspect, 'auto'>, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3 };

export function contentAspect(edits: EditState, srcW: number, srcH: number) {
  return (edits.crop.w * srcW) / Math.max(1, edits.crop.h * srcH);
}

/** Output canvas size. `short` is the short-side resolution (720, 1080, 2160). */
export const isFullFrame = (edits: EditState) => edits.background.kind === 'none';

export function outputSize(edits: EditState, srcW: number, srcH: number, short: number) {
  const a = edits.aspect === 'auto' || isFullFrame(edits) ? contentAspect(edits, srcW, srcH) : ASPECTS[edits.aspect];
  let w: number, h: number;
  if (a >= 1) { h = short; w = short * a; } else { w = short; h = short / a; }
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { w: even(w), h: even(h) };
}

export function contentRect(edits: EditState, W: number, H: number, srcW: number, srcH: number) {
  if (isFullFrame(edits)) return { x: 0, y: 0, w: W, h: H };
  const pad = edits.frame.padding * Math.min(W, H);
  const aw = Math.max(10, W - pad * 2), ah = Math.max(10, H - pad * 2);
  const a = contentAspect(edits, srcW, srcH);
  let w = aw, h = aw / a;
  if (h > ah) { h = ah; w = ah * a; }
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function squirclePath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  const n = 4.2;
  ctx.beginPath();
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const x = cx + r * Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
    const y = cy + r * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function drawBackground(ctx: CanvasRenderingContext2D, W: number, H: number, bg: Background, bgImage: CanvasImageSource | null) {
  if (bg.kind === 'none') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); return; }
  if (bg.kind === 'image' && bgImage) {
    const iw = (bgImage as HTMLImageElement).naturalWidth || (bgImage as ImageBitmap).width;
    const ih = (bgImage as HTMLImageElement).naturalHeight || (bgImage as ImageBitmap).height;
    const s = Math.max(W / iw, H / ih);
    ctx.save();
    if (bg.blur) ctx.filter = `blur(${bg.blur * Math.min(W, H) / 1000}px)`;
    ctx.drawImage(bgImage, (W - iw * s) / 2, (H - ih * s) / 2, iw * s, ih * s);
    ctx.restore();
    return;
  }
  if (bg.kind === 'solid' || bg.colors.length < 2) {
    ctx.fillStyle = bg.colors[0] ?? BRAND.teal;
    ctx.fillRect(0, 0, W, H);
  } else {
    const a = (bg.angle * Math.PI) / 180;
    const len = Math.abs(W * Math.sin(a)) + Math.abs(H * Math.cos(a));
    const dx = (Math.sin(a) * len) / 2, dy = (-Math.cos(a) * len) / 2;
    const g = ctx.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy);
    bg.colors.forEach((c, i) => g.addColorStop(i / (bg.colors.length - 1), c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  if (bg.glow) {
    const m = Math.max(W, H);
    const g1 = ctx.createRadialGradient(W * 0.88, H * 0.08, 0, W * 0.88, H * 0.08, m * 0.55);
    g1.addColorStop(0, 'rgba(253,185,2,0.32)');
    g1.addColorStop(1, 'rgba(253,185,2,0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);
    const g2 = ctx.createRadialGradient(W * 0.08, H * 0.95, 0, W * 0.08, H * 0.95, m * 0.5);
    g2.addColorStop(0, 'rgba(120,220,210,0.22)');
    g2.addColorStop(1, 'rgba(120,220,210,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, H);
  }
}

function drawPointer(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(0, 19); ctx.lineTo(4.6, 14.8); ctx.lineTo(7.8, 22); ctx.lineTo(11, 20.6);
  ctx.lineTo(7.9, 13.6); ctx.lineTo(14, 13.4); ctx.closePath();
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1.5;
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111'; ctx.stroke();
  ctx.restore();
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  W: number, H: number,
  edits: EditState,
  d: Derived,
  src: FrameSources,
  t: number,
) {
  const U = Math.min(W, H) / 1000;
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  drawBackground(ctx, W, H, edits.background, d.bgImage);
  const full = isFullFrame(edits);

  const cr = contentRect(edits, W, H, src.srcW, src.srcH);
  const radius = full ? 0 : edits.frame.radius * U;
  const view: NRect = zoomWindow(d.zoom, edits.crop, t);
  const zoomScale = edits.crop.w / view.w;

  // Shadow
  if (!full && edits.frame.shadow > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0, 20, 22, ${0.25 + edits.frame.shadow * 0.35})`;
    ctx.shadowBlur = 80 * edits.frame.shadow * U;
    ctx.shadowOffsetY = 24 * edits.frame.shadow * U;
    roundRectPath(ctx, cr.x, cr.y, cr.w, cr.h, radius);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();
  }

  // Screen content (zoomed window), clipped to the rounded frame
  ctx.save();
  roundRectPath(ctx, cr.x, cr.y, cr.w, cr.h, radius);
  ctx.clip();
  ctx.fillStyle = '#000';
  ctx.fillRect(cr.x, cr.y, cr.w, cr.h);
  ctx.drawImage(src.screen, view.x * src.srcW, view.y * src.srcH, view.w * src.srcW, view.h * src.srcH, cr.x, cr.y, cr.w, cr.h);

  const toCanvas = (p: { x: number; y: number }) => ({
    x: cr.x + ((p.x - view.x) / view.w) * cr.w,
    y: cr.y + ((p.y - view.y) / view.h) * cr.h,
  });

  // Click ripples
  if (edits.cursor.show && edits.cursor.ripple) {
    for (const c of d.clicks) {
      const age = t - c.t;
      if (age < 0 || age > 0.65) continue;
      const k = easeOutCubic(age / 0.65);
      const p = toCanvas(c);
      ctx.beginPath();
      ctx.arc(p.x, p.y, (10 + 46 * k) * U * edits.cursor.scale * Math.sqrt(zoomScale), 0, Math.PI * 2);
      ctx.strokeStyle = edits.cursor.color;
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = 5 * U * (1 - k * 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7 * U * (1 - k), 0, Math.PI * 2);
      ctx.fillStyle = edits.cursor.color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // Cursor halo / pointer
  if (edits.cursor.show) {
    const p = cursorAt(d.cursor, t);
    if (p) {
      const q = toCanvas(p);
      const s = edits.cursor.scale * Math.sqrt(zoomScale);
      if (edits.cursor.halo) {
        const r = 30 * U * s;
        const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r);
        g.addColorStop(0, hexA(edits.cursor.color, 0.45));
        g.addColorStop(1, hexA(edits.cursor.color, 0));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
      }
      if (edits.cursor.customPointer) drawPointer(ctx, q.x, q.y, 26 * U * s);
    }
  }
  ctx.restore();

  if (!full && edits.frame.border) {
    roundRectPath(ctx, cr.x + 0.5, cr.y + 0.5, cr.w - 1, cr.h - 1, radius);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = Math.max(1, 2 * U);
    ctx.stroke();
  }

  // Webcam bubble
  if (edits.webcam.show && src.cam) {
    const size = edits.webcam.size * Math.min(W, H);
    const r = size / 2;
    const cx = clamp(edits.webcam.x * W, r, W - r), cy = clamp(edits.webcam.y * H, r, H - r);
    const shape = () => {
      if (edits.webcam.shape === 'circle') { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); }
      else if (edits.webcam.shape === 'squircle') squirclePath(ctx, cx, cy, r);
      else roundRectPath(ctx, cx - r, cy - r, size, size, size * 0.18);
    };
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 30 * U; ctx.shadowOffsetY = 10 * U;
    shape(); ctx.fillStyle = '#000'; ctx.fill();
    ctx.restore();
    ctx.save();
    shape(); ctx.clip();
    const fx = applyCamFx(src.cam.img, src.cam.w, src.cam.h, edits.webcam, src.cam.key);
    const { img, w, h } = fx ?? src.cam;
    const s = Math.max(size / w, size / h);
    if (edits.webcam.mirror) { ctx.translate(cx, cy); ctx.scale(-1, 1); ctx.translate(-cx, -cy); }
    ctx.drawImage(img, cx - (w * s) / 2, cy - (h * s) / 2, w * s, h * s);
    ctx.restore();
    if (edits.webcam.border) {
      shape();
      ctx.strokeStyle = edits.webcam.ringColor ?? BRAND.gold;
      ctx.lineWidth = 6 * U;
      ctx.stroke();
    }
  }

  // Keystroke HUD
  if (edits.keys.show && d.keys.length) {
    const active = d.keys.filter((k) => t >= k.t && t <= k.end).slice(-1)[0];
    if (active) {
      const alpha = Math.min(1, (t - active.t) / 0.12, (active.end - t) / 0.25);
      const fs = 30 * U;
      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `600 ${fs}px Inter, "Segoe UI", system-ui, sans-serif`;
      const padX = 16 * U, gap = 10 * U, capH = fs * 1.6;
      const widths = active.label.map((l) => Math.max(capH, ctx.measureText(l).width + padX * 2));
      const total = widths.reduce((a, b) => a + b, 0) + gap * (widths.length - 1) + 28 * U;
      const bx = (W - total) / 2;
      const by = edits.keys.position === 'top' ? 40 * U : H - capH - 64 * U;
      roundRectPath(ctx, bx, by - 14 * U, total, capH + 28 * U, 22 * U);
      ctx.fillStyle = 'rgba(0, 46, 50, 0.88)';
      ctx.fill();
      let x = bx + 14 * U;
      active.label.forEach((l, i) => {
        roundRectPath(ctx, x, by, widths[i], capH, 12 * U);
        ctx.fillStyle = i === active.label.length - 1 ? BRAND.gold : 'rgba(255,255,255,0.14)';
        ctx.fill();
        ctx.fillStyle = i === active.label.length - 1 ? BRAND.deep : '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(l, x + widths[i] / 2, by + capH / 2 + 1);
        x += widths[i] + gap;
      });
      ctx.restore();
    }
  }
  ctx.restore();
}

function hexA(hex: string, a: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
