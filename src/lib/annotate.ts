// Annotation model + renderer (image-pixel coordinates).
import { BRAND } from './brand';

export type Tool = 'select' | 'arrow' | 'rect' | 'ellipse' | 'pen' | 'marker' | 'text' | 'step' | 'pixelate' | 'blur' | 'spotlight';

interface Base { id: string; color: string; width: number }
export type Shape =
  | (Base & { type: 'arrow'; x1: number; y1: number; x2: number; y2: number })
  | (Base & { type: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; fill: boolean })
  | (Base & { type: 'pen' | 'marker'; pts: number[] })
  | (Base & { type: 'text'; x: number; y: number; text: string; size: number; boxed: boolean })
  | (Base & { type: 'step'; x: number; y: number; n: number; size: number })
  | RegionShape;

export type RegionShape = Base & { type: 'pixelate' | 'blur' | 'spotlight'; x: number; y: number; w: number; h: number; strength: number };

export type BoxShape = Extract<Shape, { w: number }>;
export const isBox = (s: Shape): s is BoxShape => 'w' in s && 'h' in s;

export function normBox<T extends { x: number; y: number; w: number; h: number }>(s: T): T {
  return { ...s, x: s.w < 0 ? s.x + s.w : s.x, y: s.h < 0 ? s.y + s.h : s.y, w: Math.abs(s.w), h: Math.abs(s.h) };
}

export function contrastText(hex: string) {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? BRAND.deep : '#FFFFFF';
}

export function textMetrics(ctx: CanvasRenderingContext2D, s: Extract<Shape, { type: 'text' }>) {
  ctx.font = `600 ${s.size}px Inter, "Segoe UI", system-ui, sans-serif`;
  const lines = (s.text || ' ').split('\n');
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const lh = s.size * 1.25;
  const pad = s.boxed ? s.size * 0.5 : 0;
  return { lines, w: w + pad * 2, h: lines.length * lh + pad * 2, lh, pad };
}

export function bounds(ctx: CanvasRenderingContext2D, s: Shape) {
  switch (s.type) {
    case 'arrow': return { x: Math.min(s.x1, s.x2), y: Math.min(s.y1, s.y2), w: Math.abs(s.x2 - s.x1), h: Math.abs(s.y2 - s.y1) };
    case 'pen': case 'marker': {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < s.pts.length; i += 2) { x0 = Math.min(x0, s.pts[i]); x1 = Math.max(x1, s.pts[i]); y0 = Math.min(y0, s.pts[i + 1]); y1 = Math.max(y1, s.pts[i + 1]); }
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    case 'text': { const m = textMetrics(ctx, s); return { x: s.x, y: s.y, w: m.w, h: m.h }; }
    case 'step': return { x: s.x - s.size, y: s.y - s.size, w: s.size * 2, h: s.size * 2 };
    default: return normBox(s);
  }
}

function distToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1, dy = y2 - y1;
  const l = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTest(ctx: CanvasRenderingContext2D, shapes: Shape[], x: number, y: number, tol: number): Shape | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.type === 'arrow') { if (distToSeg(x, y, s.x1, s.y1, s.x2, s.y2) < tol + s.width) return s; continue; }
    if (s.type === 'pen' || s.type === 'marker') {
      for (let k = 0; k < s.pts.length - 2; k += 2) if (distToSeg(x, y, s.pts[k], s.pts[k + 1], s.pts[k + 2], s.pts[k + 3]) < tol + s.width) return s;
      continue;
    }
    const b = bounds(ctx, s);
    const inside = x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
    if (!inside) continue;
    if ((s.type === 'rect' || s.type === 'ellipse') && !s.fill) {
      const edge = Math.min(Math.abs(x - b.x), Math.abs(x - b.x - b.w), Math.abs(y - b.y), Math.abs(y - b.y - b.h));
      if (edge > tol + s.width) continue;
    }
    return s;
  }
  return null;
}

export function moveShape(s: Shape, dx: number, dy: number): Shape {
  switch (s.type) {
    case 'arrow': return { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy };
    case 'pen': case 'marker': return { ...s, pts: s.pts.map((v, i) => v + (i % 2 ? dy : dx)) };
    default: return { ...s, x: s.x + dx, y: s.y + dy } as Shape;
  }
}

function drawArrow(ctx: CanvasRenderingContext2D, s: Extract<Shape, { type: 'arrow' }>) {
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  if (len < 2) return;
  const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
  const head = Math.min(len * 0.6, s.width * 3.2 + 10);
  const hw = head * 0.62;
  const tail = Math.max(1, s.width * 0.35);
  const neck = s.width * 0.75;
  ctx.save();
  ctx.translate(s.x1, s.y1);
  ctx.rotate(a);
  ctx.beginPath();
  ctx.moveTo(0, -tail / 2);
  ctx.lineTo(len - head * 0.82, -neck);
  ctx.lineTo(len - head, -hw);
  ctx.lineTo(len, 0);
  ctx.lineTo(len - head, hw);
  ctx.lineTo(len - head * 0.82, neck);
  ctx.lineTo(0, tail / 2);
  ctx.closePath();
  ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = s.width; ctx.shadowOffsetY = s.width * 0.3;
  ctx.fillStyle = s.color;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1, s.width * 0.28);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

function strokePath(ctx: CanvasRenderingContext2D, pts: number[]) {
  ctx.beginPath();
  if (pts.length < 4) { ctx.arc(pts[0], pts[1], 0.5, 0, Math.PI * 2); return; }
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length - 2; i += 2) {
    const mx = (pts[i] + pts[i + 2]) / 2, my = (pts[i + 1] + pts[i + 3]) / 2;
    ctx.quadraticCurveTo(pts[i], pts[i + 1], mx, my);
  }
  ctx.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
}

const scratch = typeof document !== 'undefined' ? document.createElement('canvas') : null;

function drawRedaction(ctx: CanvasRenderingContext2D, base: CanvasImageSource, s: RegionShape) {
  const b = normBox(s);
  if (b.w < 2 || b.h < 2) return;
  ctx.save();
  ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
  if (s.type === 'pixelate') {
    const cell = Math.max(4, s.strength);
    const sw = Math.max(1, Math.ceil(b.w / cell)), sh = Math.max(1, Math.ceil(b.h / cell));
    const c = scratch!;
    c.width = sw; c.height = sh;
    const x = c.getContext('2d')!;
    x.imageSmoothingEnabled = true;
    x.drawImage(base, b.x, b.y, b.w, b.h, 0, 0, sw, sh);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(c, 0, 0, sw, sh, b.x, b.y, sw * cell, sh * cell);
    ctx.imageSmoothingEnabled = true;
  } else {
    ctx.filter = `blur(${Math.max(2, s.strength * 0.6)}px)`;
    // draw a slightly larger area so edges don't fade to transparent
    const m = s.strength * 2;
    ctx.drawImage(base, b.x - m, b.y - m, b.w + m * 2, b.h + m * 2, b.x - m, b.y - m, b.w + m * 2, b.h + m * 2);
    ctx.filter = 'none';
  }
  ctx.restore();
}

export function drawShapes(ctx: CanvasRenderingContext2D, base: CanvasImageSource, W: number, H: number, shapes: Shape[]) {
  ctx.drawImage(base, 0, 0, W, H);
  for (const s of shapes) if (s.type === 'pixelate' || s.type === 'blur') drawRedaction(ctx, base, s);
  const spots = shapes.filter((s): s is RegionShape => s.type === 'spotlight');
  if (spots.length) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    for (const s of spots) { const b = normBox(s); ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(12, b.w / 4, b.h / 4)); }
    ctx.fillStyle = `rgba(0, 20, 22, ${Math.min(0.85, 0.35 + spots[0].strength / 60)})`;
    ctx.fill('evenodd');
    ctx.restore();
  }
  for (const s of shapes) {
    ctx.save();
    switch (s.type) {
      case 'arrow': drawArrow(ctx, s); break;
      case 'rect': case 'ellipse': {
        const b = normBox(s);
        ctx.beginPath();
        if (s.type === 'rect') ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(s.width * 1.5, b.w / 2, b.h / 2));
        else ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
        if (s.fill) { ctx.globalAlpha = 0.28; ctx.fillStyle = s.color; ctx.fill(); ctx.globalAlpha = 1; }
        ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = s.width; ctx.shadowOffsetY = s.width * 0.25;
        ctx.lineWidth = s.width; ctx.strokeStyle = s.color; ctx.stroke();
        break;
      }
      case 'pen': case 'marker': {
        strokePath(ctx, s.pts);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = s.color;
        if (s.type === 'marker') { ctx.globalAlpha = 0.38; ctx.lineWidth = s.width * 4; ctx.lineCap = 'square'; ctx.globalCompositeOperation = 'multiply'; }
        else ctx.lineWidth = s.width;
        ctx.stroke();
        break;
      }
      case 'text': {
        const m = textMetrics(ctx, s);
        if (s.boxed) {
          ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = s.size * 0.4; ctx.shadowOffsetY = s.size * 0.12;
          ctx.fillStyle = s.color;
          ctx.beginPath(); ctx.roundRect(s.x, s.y, m.w, m.h, s.size * 0.35); ctx.fill();
          ctx.shadowColor = 'transparent';
          ctx.fillStyle = contrastText(s.color);
        } else {
          ctx.fillStyle = s.color;
          ctx.lineWidth = Math.max(2, s.size * 0.16); ctx.strokeStyle = contrastText(s.color) === '#FFFFFF' ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.75)';
          ctx.lineJoin = 'round';
        }
        ctx.textBaseline = 'top';
        m.lines.forEach((l, i) => {
          const ty = s.y + m.pad + i * m.lh + (m.lh - s.size) / 2;
          if (!s.boxed) ctx.strokeText(l, s.x, ty);
          ctx.fillText(l, s.x + m.pad, ty);
        });
        break;
      }
      case 'step': {
        ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = s.size * 0.4; ctx.shadowOffsetY = s.size * 0.12;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        ctx.fillStyle = s.color; ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = Math.max(2, s.size * 0.14); ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.fillStyle = contrastText(s.color);
        ctx.font = `800 ${s.size * 1.05}px Inter, "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(s.n), s.x, s.y + s.size * 0.06);
        break;
      }
      default: break;
    }
    ctx.restore();
  }
}
