// Auto-zoom and cursor motion: keyframe generation + spring-smoothed tracks.
// Both tracks are precomputed so preview and export render identical frames.
import type { EditState, NRect, TelemetryEvent, ZoomSegment } from './types';
import { clamp, uid } from './util';

const RATE = 60;           // zoom track samples per second
const CURSOR_RATE = 120;   // cursor track samples per second

export function settleTime(smoothness: number) { return 0.35 + smoothness * 1.25; }

/** Turn clicks (and manual marks) into zoom segments. */
export function segmentsFromPoints(
  points: { t: number; x: number; y: number; source: ZoomSegment['source'] }[],
  smoothness: number,
  duration: number,
): ZoomSegment[] {
  const lead = settleTime(smoothness) * 0.55;
  const hold = 1.6 + smoothness * 0.8;
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const groups: { t0: number; t1: number; xs: number[]; ys: number[]; source: ZoomSegment['source'] }[] = [];
  for (const p of sorted) {
    const g = groups[groups.length - 1];
    if (g && p.t - g.t1 < 1.1 && Math.hypot(p.x - g.xs[g.xs.length - 1], p.y - g.ys[g.ys.length - 1]) < 0.12) {
      g.t1 = p.t; g.xs.push(p.x); g.ys.push(p.y);
    } else groups.push({ t0: p.t, t1: p.t, xs: [p.x], ys: [p.y], source: p.source });
  }
  return groups.map((g) => ({
    id: uid(),
    start: Math.max(0, g.t0 - lead),
    end: Math.min(duration, g.t1 + hold),
    x: g.xs.reduce((a, b) => a + b, 0) / g.xs.length,
    y: g.ys.reduce((a, b) => a + b, 0) / g.ys.length,
    scale: null,
    enabled: true,
    source: g.source,
  }));
}

export function segmentsFromTelemetry(events: TelemetryEvent[], smoothness: number, duration: number) {
  const pts = events
    .filter((e): e is Extract<TelemetryEvent, { type: 'down' | 'mark' }> => e.type === 'down' || e.type === 'mark')
    .map((e) => ({ t: e.t, x: e.x, y: e.y, source: (e.type === 'mark' ? 'mark' : 'click') as ZoomSegment['source'] }));
  return segmentsFromPoints(pts, smoothness, duration);
}

// ---------------------------------------------------------------- cursor
export interface CursorTrack { rate: number; xs: Float32Array; ys: Float32Array; visible: Uint8Array }

export function buildCursorTrack(events: TelemetryEvent[], duration: number, smoothing: number): CursorTrack | null {
  const moves = events.filter((e) => e.type === 'move' || e.type === 'down' || e.type === 'up') as { t: number; x: number; y: number }[];
  if (moves.length < 2) return null;
  const n = Math.ceil(duration * CURSOR_RATE) + 2;
  const xs = new Float32Array(n), ys = new Float32Array(n), visible = new Uint8Array(n);
  const omega = smoothing <= 0.01 ? 0 : 60 / (1 + smoothing * 14); // higher smoothing = slower spring
  let j = 0;
  let px = moves[0].x, py = moves[0].y, vx = 0, vy = 0;
  const dt = 1 / CURSOR_RATE;
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    while (j < moves.length - 2 && moves[j + 1].t <= t) j++;
    const a = moves[j], b = moves[Math.min(j + 1, moves.length - 1)];
    let tx: number, ty: number;
    if (t <= a.t) { tx = a.x; ty = a.y; }
    else if (t >= b.t) { tx = b.x; ty = b.y; }
    else { const k = (t - a.t) / Math.max(1e-6, b.t - a.t); tx = a.x + (b.x - a.x) * k; ty = a.y + (b.y - a.y) * k; }
    if (omega === 0) { px = tx; py = ty; }
    else {
      for (let s = 0; s < 2; s++) {
        const h = dt / 2;
        vx += (-2 * omega * vx - omega * omega * (px - tx)) * h; px += vx * h;
        vy += (-2 * omega * vy - omega * omega * (py - ty)) * h; py += vy * h;
      }
    }
    xs[i] = px; ys[i] = py;
    visible[i] = t >= moves[0].t - 0.2 ? 1 : 0;
  }
  return { rate: CURSOR_RATE, xs, ys, visible };
}

export function cursorAt(track: CursorTrack | null, t: number) {
  if (!track) return null;
  const f = clamp(t * track.rate, 0, track.xs.length - 1);
  const i = Math.floor(f), k = f - i, i2 = Math.min(i + 1, track.xs.length - 1);
  if (!track.visible[i]) return null;
  return { x: track.xs[i] + (track.xs[i2] - track.xs[i]) * k, y: track.ys[i] + (track.ys[i2] - track.ys[i]) * k };
}

// ---------------------------------------------------------------- zoom
export interface ZoomTrack { rate: number; s: Float32Array; x: Float32Array; y: Float32Array }

export function buildZoomTrack(edits: EditState, duration: number, cursor: CursorTrack | null): ZoomTrack {
  const n = Math.ceil(duration * RATE) + 2;
  const S = new Float32Array(n), X = new Float32Array(n), Y = new Float32Array(n);
  const segs = edits.zoom.auto ? edits.zoom.segments.filter((s) => s.enabled).sort((a, b) => a.start - b.start) : [];
  const T = settleTime(edits.zoom.smoothness);
  const omega = 6 / T;
  const c = edits.crop;
  let ls = 0, lv = 0;                         // log-scale and velocity
  let fx = c.x + c.w / 2, fy = c.y + c.h / 2, vx = 0, vy = 0;
  const dt = 1 / RATE;
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    let active: ZoomSegment | null = null;
    for (const s of segs) if (s.start <= t && t < s.end && (!active || s.start >= active.start)) active = s;
    const targetS = active ? (active.scale ?? edits.zoom.scale) : 1;
    let tx = fx, ty = fy;
    if (active) {
      tx = active.x; ty = active.y;
      if (edits.zoom.followCursor && cursor) {
        const p = cursorAt(cursor, t);
        if (p) { tx = active.x * 0.35 + p.x * 0.65; ty = active.y * 0.35 + p.y * 0.65; }
      }
    }
    const lt = Math.log(targetS);
    if (Math.exp(ls) < 1.03 && targetS > 1.03) { fx = tx; fy = ty; vx = vy = 0; } // jump focus while unzoomed
    for (let s = 0; s < 4; s++) {
      const h = dt / 4;
      lv += (-2 * omega * lv - omega * omega * (ls - lt)) * h; ls += lv * h;
      vx += (-2 * omega * vx - omega * omega * (fx - tx)) * h; fx += vx * h;
      vy += (-2 * omega * vy - omega * omega * (fy - ty)) * h; fy += vy * h;
    }
    S[i] = Math.max(1, Math.exp(ls)); X[i] = fx; Y[i] = fy;
  }
  return { rate: RATE, s: S, x: X, y: Y };
}

/** Visible source window (normalized) for time t. */
export function zoomWindow(track: ZoomTrack | null, crop: NRect, t: number): NRect {
  if (!track) return crop;
  const f = clamp(t * track.rate, 0, track.s.length - 1);
  const i = Math.floor(f), k = f - i, i2 = Math.min(i + 1, track.s.length - 1);
  const s = track.s[i] + (track.s[i2] - track.s[i]) * k;
  const x = track.x[i] + (track.x[i2] - track.x[i]) * k;
  const y = track.y[i] + (track.y[i2] - track.y[i]) * k;
  const w = crop.w / s, h = crop.h / s;
  const cx = clamp(x, crop.x + w / 2, crop.x + crop.w - w / 2);
  const cy = clamp(y, crop.y + h / 2, crop.y + crop.h - h / 2);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

// ---------------------------------------------------------------- keys
const KEY_LABEL: Record<string, string> = {
  Meta: '⌘', Command: '⌘', Ctrl: 'Ctrl', Control: 'Ctrl', Alt: 'Alt', Option: '⌥', Shift: '⇧',
  Enter: '↵', Return: '↵', Backspace: '⌫', Delete: 'Del', Tab: '⇥', Escape: 'Esc', Space: 'Space',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Up: '↑', Down: '↓', Left: '←', Right: '→',
};
export const keyLabel = (k: string) => KEY_LABEL[k] ?? (k.length === 1 ? k.toUpperCase() : k);
const SPECIAL = new Set(['Enter', 'Return', 'Tab', 'Escape', 'Backspace', 'Delete', 'Space', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']);
const MODS = new Set(['Meta', 'Command', 'Ctrl', 'Control', 'Alt', 'Option', 'Shift']);

export interface KeyBadge { t: number; end: number; label: string[] }

/** Collapse key events into on-screen badges. */
export function buildKeyBadges(events: TelemetryEvent[], mode: 'shortcuts' | 'all'): KeyBadge[] {
  const out: KeyBadge[] = [];
  for (const e of events) {
    if (e.type !== 'key' || MODS.has(e.key)) continue;
    const hasMod = e.mods.some((m) => m !== 'Shift');
    if (mode === 'shortcuts' && !hasMod && !SPECIAL.has(e.key)) continue;
    const label = [...e.mods.map(keyLabel), mode === 'all' && !hasMod && e.key.length === 1 ? e.key : keyLabel(e.key)];
    const prev = out[out.length - 1];
    if (mode === 'all' && prev && !hasMod && e.key.length === 1 && e.t - prev.end < 0.2 && prev.label.length === 1 && prev.label[0].length < 24 && !SPECIAL.has(e.key)) {
      prev.label[0] += e.key;          // typing collapses into one word badge
      prev.end = e.t + 1.4;
      continue;
    }
    out.push({ t: e.t, end: e.t + 1.4, label });
  }
  return out;
}
