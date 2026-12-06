#!/usr/bin/env node
// Cast desktop helper.
// Browsers can't see the pointer outside their own tab, so this companion hooks
// global mouse/keyboard events and streams them to Cast over a local WebSocket.
// Events are only sent while Cast has "armed" the helper for a recording.
//
// Global hotkeys (work from any app while recording):
//   Ctrl+Alt+S  stop recording     Ctrl+Alt+P  pause / resume     Ctrl+Alt+Z  mark a zoom point
//
// Options: --port 3451  --host 127.0.0.1  --coords logical|physical
import { WebSocketServer } from 'ws';
import { uIOhook, UiohookKey } from 'uiohook-napi';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : def; };
const PORT = Number(arg('port', process.env.CAST_HELPER_PORT ?? 3451));
const HOST = arg('host', '127.0.0.1');
// macOS reports points (logical); Windows/Linux report device pixels.
const COORDS = arg('coords', process.platform === 'darwin' ? 'logical' : 'physical');

const NAMES = Object.fromEntries(Object.entries(UiohookKey).map(([k, v]) => [v, k]));
const PRETTY = { Ctrl: 'Ctrl', CtrlRight: 'Ctrl', Alt: 'Alt', AltRight: 'Alt', Shift: 'Shift', ShiftRight: 'Shift', Meta: 'Meta', MetaRight: 'Meta', Escape: 'Escape', Enter: 'Enter', Backspace: 'Backspace', Tab: 'Tab', Space: 'Space', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', Delete: 'Delete' };
const keyName = (code) => { const n = NAMES[code] ?? `Key${code}`; return PRETTY[n] ?? (n.length === 1 ? n.toLowerCase() : n); };
const mods = (e) => [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && (process.platform === 'darwin' ? 'Meta' : 'Win')].filter(Boolean);

const wss = new WebSocketServer({ host: HOST, port: PORT });
const armed = new Set();
const send = (msg, onlyArmed = true) => {
  const s = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === 1 && (!onlyArmed || armed.has(c))) c.send(s);
};

wss.on('connection', (ws, req) => {
  console.log(`Cast connected from ${req.headers.origin ?? 'unknown origin'}`);
  ws.send(JSON.stringify({ type: 'hello', version: '1.0.0', platform: process.platform, coordSpace: COORDS }));
  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(String(raw));
      if (m.type === 'arm') { armed.add(ws); console.log('● recording — telemetry on'); }
      if (m.type === 'disarm') { armed.delete(ws); console.log('■ stopped — telemetry off'); }
    } catch { /* ignore */ }
  });
  ws.on('close', () => armed.delete(ws));
});

let lastMove = 0;
uIOhook.on('mousemove', (e) => {
  if (!armed.size) return;
  const now = Date.now();
  if (now - lastMove < 8) return;
  lastMove = now;
  send({ type: 'move', x: e.x, y: e.y });
});
uIOhook.on('mousedown', (e) => armed.size && send({ type: 'down', x: e.x, y: e.y, button: e.button }));
uIOhook.on('mouseup', (e) => armed.size && send({ type: 'up', x: e.x, y: e.y, button: e.button }));
uIOhook.on('keydown', (e) => {
  if (e.ctrlKey && e.altKey && !e.shiftKey) {
    const action = e.keycode === UiohookKey.S ? 'stop' : e.keycode === UiohookKey.P ? 'pause' : e.keycode === UiohookKey.Z ? 'mark' : null;
    if (action) { send({ type: 'hotkey', action }); return; }
  }
  if (!armed.size) return;
  send({ type: 'key', key: keyName(e.keycode), mods: mods(e) });
});

uIOhook.start();
console.log(`Cast helper listening on ws://${HOST}:${PORT} (coords: ${COORDS}). Leave this running while you record.`);
process.on('SIGINT', () => { uIOhook.stop(); process.exit(0); });
