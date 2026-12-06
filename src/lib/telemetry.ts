// Cursor / click / keyboard telemetry.
//
// The Cast desktop app streams global cursor, click and key events itself.
// In a browser, which can't see the pointer outside its tab, Cast talks to the
// optional desktop helper (helper/cast-helper.mjs) over a local WebSocket; the
// helper only emits events while Cast has "armed" it for a recording.
import type { TelemetryEvent } from './types';
import { desktop } from './desktop';

export type BridgeStatus = 'off' | 'connecting' | 'connected';

export interface HelperMessage {
  type: 'hello' | 'move' | 'down' | 'up' | 'key' | 'hotkey';
  x?: number; y?: number; button?: number;
  key?: string; mods?: string[];
  action?: 'stop' | 'pause' | 'mark';
  coordSpace?: 'logical' | 'physical';
  platform?: string; version?: string;
  screen?: { width: number; height: number; scale: number };
}

type Listener = (m: HelperMessage) => void;

export const DEFAULT_BRIDGE_URL = 'ws://127.0.0.1:3451';

export class TelemetryBridge {
  status: BridgeStatus = 'off';
  hello: HelperMessage | null = null;
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private statusListeners = new Set<(s: BridgeStatus) => void>();
  private retry: number | null = null;
  private wanted = false;

  constructor(public url = localStorage.getItem('cast.bridgeUrl') || DEFAULT_BRIDGE_URL) {}

  start() {
    this.wanted = true;
    if (!this.ws) this.connect();
  }

  stop() {
    this.wanted = false;
    if (this.retry) clearTimeout(this.retry);
    this.ws?.close();
    this.ws = null;
    this.setStatus('off');
  }

  setUrl(url: string) {
    this.url = url;
    localStorage.setItem('cast.bridgeUrl', url);
    this.ws?.close();
  }

  private setStatus(s: BridgeStatus) {
    this.status = s;
    this.statusListeners.forEach((l) => l(s));
  }

  private connect() {
    if (!this.wanted) return;
    this.setStatus('connecting');
    let ws: WebSocket;
    try { ws = new WebSocket(this.url); } catch { this.scheduleRetry(); return; }
    this.ws = ws;
    ws.onopen = () => this.setStatus('connected');
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(String(ev.data)) as HelperMessage;
        if (m.type === 'hello') this.hello = m;
        this.listeners.forEach((l) => l(m));
      } catch { /* ignore malformed */ }
    };
    ws.onclose = () => {
      this.ws = null;
      this.hello = null;
      if (this.wanted) { this.setStatus('connecting'); this.scheduleRetry(); } else this.setStatus('off');
    };
    ws.onerror = () => ws.close();
  }

  private scheduleRetry() {
    if (this.retry) clearTimeout(this.retry);
    this.retry = window.setTimeout(() => this.connect(), 4000);
  }

  send(msg: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  on(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  onStatus(l: (s: BridgeStatus) => void) { this.statusListeners.add(l); return () => { this.statusListeners.delete(l); }; }

  /** Convert helper screen coordinates into normalized (0..1) capture coordinates. */
  normalize(x: number, y: number) {
    const h = this.hello;
    let w: number, hgt: number;
    if (h?.screen) { w = h.screen.width; hgt = h.screen.height; }
    else {
      const physical = h?.coordSpace === 'physical';
      const k = physical ? window.devicePixelRatio || 1 : 1;
      w = window.screen.width * k; hgt = window.screen.height * k;
    }
    return { x: x / w, y: y / hgt };
  }
}

export const bridge = new TelemetryBridge();

/** Records telemetry against a pausable clock (seconds since recording start). */
export class TelemetryRecorder {
  events: TelemetryEvent[] = [];
  private t0 = 0;
  private pausedAt: number | null = null;
  private pausedTotal = 0;
  private off: (() => void) | null = null;
  private lastMove = 0;
  onHotkey: ((a: 'stop' | 'pause' | 'mark') => void) | null = null;
  onClick: (() => void) | null = null;

  now() {
    const ref = this.pausedAt ?? performance.now();
    return (ref - this.t0 - this.pausedTotal) / 1000;
  }

  start() {
    this.t0 = performance.now();
    this.events = [];
    this.pausedAt = null;
    this.pausedTotal = 0;
    const record = (type: string, t: number, p: { x: number; y: number } | null, extra: { button?: number; key?: string; mods?: string[] }) => {
      if ((type === 'move' || type === 'down' || type === 'up') && p) {
        if (type === 'move') {
          if (t - this.lastMove < 1 / 90) return;
          this.lastMove = t;
          this.events.push({ t, type: 'move', x: p.x, y: p.y });
        } else {
          this.events.push({ t, type: type as 'down' | 'up', x: p.x, y: p.y, button: extra.button ?? 1 });
          if (type === 'down') this.onClick?.();
        }
      } else if (type === 'key' && extra.key) {
        this.events.push({ t, type: 'key', key: extra.key, mods: extra.mods ?? [] });
      }
    };
    if (desktop) {
      // Coordinates arrive already normalized to the captured display.
      this.off = desktop.onTelemetry((m) => {
        if (this.pausedAt !== null) return;
        record(m.type, this.now(), m.x !== undefined && m.y !== undefined ? { x: m.x, y: m.y } : null, m);
      });
      return;
    }
    bridge.send({ type: 'arm' });
    this.off = bridge.on((m) => {
      if (m.type === 'hotkey' && m.action) { this.onHotkey?.(m.action); return; }
      if (this.pausedAt !== null) return;
      record(m.type, this.now(), m.x !== undefined && m.y !== undefined ? bridge.normalize(m.x, m.y) : null, { button: m.button, key: m.key, mods: m.mods });
    });
  }

  mark() {
    const last = [...this.events].reverse().find((e) => e.type === 'move' || e.type === 'down');
    const p = last && 'x' in last ? { x: last.x, y: last.y } : { x: 0.5, y: 0.5 };
    this.events.push({ t: this.now(), type: 'mark', ...p });
  }

  pause() { if (this.pausedAt === null) this.pausedAt = performance.now(); }
  resume() {
    if (this.pausedAt !== null) { this.pausedTotal += performance.now() - this.pausedAt; this.pausedAt = null; }
  }

  stop() {
    if (desktop) void desktop.telemetryStop(); else bridge.send({ type: 'disarm' });
    this.off?.();
    this.off = null;
    return this.events;
  }
}
