// Cast by ACEEN — desktop app (Electron main process).
//
// Runs the same React app as the web build, served from the private cast:// scheme,
// and adds what a browser tab can't do: a tray icon, global hotkeys, a native
// region overlay across every display, its own screen/window picker with system
// audio, always-on-top recording controls and pins hidden from capture, global
// cursor/click/key telemetry, and real file copy to the clipboard.
'use strict';

const {
  app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, desktopCapturer, screen, session,
  protocol, clipboard, nativeImage, dialog, shell, Notification, safeStorage,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const { execFile } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ICON = path.join(DIST, process.platform === 'win32' ? 'favicon.ico' : 'icon-512x512.png');
const TRAY_ICON = path.join(DIST, process.platform === 'darwin' ? 'favicon-16x16.png' : 'favicon-32x32.png');
const DEV_URL = process.env.CAST_DEV_URL || '';
const APP_URL = DEV_URL || 'cast://app/index.html';
const BRAND = { teal: '#004C52', gold: '#FDB902', paper: '#F8F8F8', deep: '#002E32' };

let defaults = {};
try { defaults = JSON.parse(fs.readFileSync(path.join(__dirname, 'defaults.json'), 'utf8')); } catch { /* optional */ }
// Builds made with CAST_LINK=0 leave the Link feature (uploads to a share destination) out entirely:
// no share code, no file-transfer library, no Link buttons. See scripts/build-desktop.cjs.
const LINK = defaults.link !== false;
const shareMod = LINK ? require('./share.cjs') : null;

protocol.registerSchemesAsPrivileged([
  { scheme: 'cast', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true, corsEnabled: true } },
]);

// A bug in a background handler shouldn't interrupt the user with a modal error box:
// log it to <userData>/cast.log instead and keep running.
function logError(kind, err) {
  try {
    const line = `[${new Date().toISOString()}] ${kind}: ${err && err.stack || err}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'cast.log'), line);
  } catch { /* nowhere to log */ }
  console.error(kind, err);
}
process.on('uncaughtException', (e) => logError('uncaughtException', e));
process.on('unhandledRejection', (e) => logError('unhandledRejection', e));

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('com.aceen.cast');

// ------------------------------------------------------------------ settings
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const DEFAULT_SETTINGS = () => ({
  hotkeys: { region: 'Alt+Shift+S', fullscreen: 'Alt+Shift+F', window: 'Alt+Shift+W', record: 'Alt+Shift+R', pause: 'Alt+Shift+P', mark: 'Alt+Shift+Z' },
  afterCapture: { copy: true, openEditor: true, save: false },
  saveFolder: path.join(app.getPath('documents'), 'Cast'),
  ...(LINK ? { share: shareMod.defaultShare(defaults) } : {}),
  closeToTray: true,
  launchAtLogin: false,
});
let settings;
function loadSettings() {
  const d = DEFAULT_SETTINGS();
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8'));
    settings = { ...d, ...s, hotkeys: { ...d.hotkeys, ...s.hotkeys }, afterCapture: { ...d.afterCapture, ...s.afterCapture }, ...(LINK ? { share: shareMod.migrate(s, defaults) } : {}) };
    if (LINK) delete settings.shareServer; // without Link, any saved share settings are left as they are
  } catch { settings = d; }
}
let _secrets;
const secrets = () => (_secrets ??= shareMod.makeSecrets(safeStorage));
const publicSettings = () => {
  if (LINK) return { ...settings, share: shareMod.publicView(settings.share) };
  const { share: _s, shareServer: _o, ...rest } = settings;
  return rest;
};
function saveSettings() {
  fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true });
  fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2));
}

// ------------------------------------------------------------------ cast:// protocol
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.tflite': 'application/octet-stream',
  '.woff2': 'font/woff2', '.map': 'application/json',
};
function serveApp() {
  protocol.handle('cast', async (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    let file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST)) return new Response('Forbidden', { status: 403 });
    try { if ((await fsp.stat(file)).isDirectory()) file = path.join(DIST, 'index.html'); } catch { file = path.join(DIST, 'index.html'); }
    const body = await fsp.readFile(file);
    return new Response(body, {
      headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' },
    });
  });
}

// ------------------------------------------------------------------ windows
let mainWin = null;
let tray = null;
let quitting = false;
let hudWin = null;
let frameWin = null;
let recPhase = 'idle';
const pins = new Map();       // webContents.id -> pin data
const overlays = new Map();   // webContents.id -> overlay data
let overlaySession = null;    // { resolve, windows }

const startHidden = process.argv.includes('--hidden');

function createMainWindow() {
  const mac = process.platform === 'darwin';
  const win = process.platform === 'win32';
  mainWin = new BrowserWindow({
    width: 1320, height: 860, minWidth: 1040, minHeight: 680,
    show: false,
    title: 'Cast by ACEEN',
    icon: ICON,
    backgroundColor: BRAND.paper,
    // Windows: the Cast header is the title bar (native caption buttons overlaid). Linux keeps its own frame.
    titleBarStyle: mac ? 'hiddenInset' : win ? 'hidden' : 'default',
    titleBarOverlay: win ? { color: '#ffffff', symbolColor: BRAND.teal, height: 55 } : undefined,
    trafficLightPosition: mac ? { x: 16, y: 20 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,   // keep recording/encoding at full speed when hidden
      spellcheck: false,
    },
  });
  mainWin.loadURL(APP_URL);
  mainWin.once('ready-to-show', () => { if (!startHidden) mainWin.show(); });
  mainWin.on('close', (e) => {
    if (quitting || !settings.closeToTray) return;
    e.preventDefault();
    mainWin.hide();
    releaseDevices();
    if (!settings._trayHintShown && Notification.isSupported()) {
      new Notification({ title: 'Cast is still running', body: `Find it in the tray. ${settings.hotkeys.region} takes a region screenshot.`, icon: ICON }).show();
      settings._trayHintShown = true; saveSettings();
    }
  });
  mainWin.on('closed', () => { mainWin = null; });
  hardenContents(mainWin.webContents);
}

/** Bring the main window up as a normal taskbar window, in front (e.g. opened from the tray). */
function showMain() {
  if (!mainWin) createMainWindow();
  mainWin.setSkipTaskbar(false);
  if (mainWin.isMinimized()) mainWin.restore();
  const reveal = () => {
    mainWin.show();
    // Windows won't let a background process steal focus; briefly going on top gets past that.
    if (process.platform === 'win32') { mainWin.setAlwaysOnTop(true); mainWin.setAlwaysOnTop(false); }
    mainWin.moveTop();
    mainWin.focus();
  };
  if (mainWin.webContents.isLoading()) mainWin.once('ready-to-show', reveal); else reveal();
}

/** Closed to the tray: leave the recorder so the camera and microphone are switched off. */
function releaseDevices() {
  if (!mainWin || recPhase !== 'idle') return;
  if (/#\/record\b/.test(mainWin.webContents.getURL())) send({ type: 'navigate', route: '/' });
}

function send(cmd) {
  if (!mainWin) createMainWindow();
  const go = () => mainWin.webContents.send('command', cmd);
  if (mainWin.webContents.isLoading()) mainWin.webContents.once('did-finish-load', go); else go();
}

function hardenContents(wc) {
  wc.setWindowOpenHandler(({ url }) => {
    if (/^(https?:\/\/|mailto:|tel:)/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (url.startsWith('cast://') || (DEV_URL && url.startsWith(DEV_URL))) return;
    e.preventDefault();
    if (/^(mailto:|tel:)/.test(url)) shell.openExternal(url);   // contact links in About
  });
}

function helperWindow(opts) {
  const w = new BrowserWindow({
    frame: false, show: false, skipTaskbar: true, resizable: false, minimizable: false, maximizable: false,
    fullscreenable: false, hasShadow: false, backgroundColor: '#00000000', ...opts,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false, ...(opts.webPreferences || {}) },
  });
  hardenContents(w.webContents);
  return w;
}

const routeUrl = (route) => (DEV_URL ? `${DEV_URL.replace(/\/$/, '')}/#/${route}` : `cast://app/index.html#/${route}`);
const cursorDisplay = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
const displayById = (id) => screen.getAllDisplays().find((d) => String(d.id) === String(id)) || cursorDisplay();

// ------------------------------------------------------------------ tray + menu
function buildTray() {
  const img = nativeImage.createFromPath(TRAY_ICON);
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('Cast by ACEEN');
  tray.on('click', () => showMain());
  tray.on('double-click', () => showMain());
  refreshTrayMenu();
}
function refreshTrayMenu() {
  if (!tray) return;
  const hk = settings.hotkeys;
  const recording = recPhase === 'recording' || recPhase === 'paused' || recPhase === 'countdown';
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Cast by ACEEN', enabled: false, icon: nativeImage.createFromPath(TRAY_ICON).resize({ width: 16 }) },
    { type: 'separator' },
    { label: 'Region screenshot', accelerator: hk.region || undefined, click: () => capture('region') },
    { label: 'Full-screen screenshot', accelerator: hk.fullscreen || undefined, click: () => capture('monitor') },
    { label: 'Window screenshot', accelerator: hk.window || undefined, click: () => { showMain(); send({ type: 'shot', mode: 'window' }); } },
    { type: 'separator' },
    recording
      ? { label: 'Stop recording', accelerator: hk.record || undefined, click: () => send({ type: 'record', action: 'stop' }) }
      : { label: 'Start recording', accelerator: hk.record || undefined, click: () => send({ type: 'record', action: 'toggle' }) },
    { label: 'New recording…', click: () => { showMain(); send({ type: 'navigate', route: '/record' }); } },
    { type: 'separator' },
    { label: 'Open Cast', click: () => showMain() },
    { label: 'Settings…', click: () => send({ type: 'settings' }) },
    { type: 'separator' },
    { label: 'Quit Cast', click: () => { quitting = true; app.quit(); } },
  ]));
}

function buildAppMenu() {
  if (process.platform !== 'darwin') { Menu.setApplicationMenu(null); return; }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { label: 'Capture', submenu: [
      { label: 'Region screenshot', click: () => capture('region') },
      { label: 'Full-screen screenshot', click: () => capture('monitor') },
      { label: 'Start / stop recording', click: () => send({ type: 'record', action: 'toggle' }) },
    ] },
    { role: 'windowMenu' },
  ]));
}

// ------------------------------------------------------------------ global hotkeys
const HOTKEY_ACTIONS = {
  region: () => capture('region'),
  fullscreen: () => capture('monitor'),
  window: () => { showMain(); send({ type: 'shot', mode: 'window' }); },
  record: () => send({ type: 'record', action: 'toggle' }),
  pause: () => send({ type: 'record', action: 'pause' }),
  mark: () => send({ type: 'record', action: 'mark' }),
};
const DURING_RECORDING = new Set(['pause', 'mark']);
/** Registers hotkeys; pause/mark only while recording so they don't steal keys otherwise. Returns failures. */
function registerHotkeys() {
  globalShortcut.unregisterAll();
  const failed = [];
  const active = recPhase === 'recording' || recPhase === 'paused';
  for (const [name, accel] of Object.entries(settings.hotkeys)) {
    if (!accel || (DURING_RECORDING.has(name) && !active)) continue;
    try { if (!globalShortcut.register(accel, HOTKEY_ACTIONS[name])) failed.push(`${accel} (${name})`); }
    catch { failed.push(`${accel} (${name})`); }
  }
  refreshTrayMenu();
  return failed;
}

// ------------------------------------------------------------------ capture
async function screenImage(display) {
  const size = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const all = screen.getAllDisplays();
  const src = sources.find((s) => s.display_id === String(display.id)) || sources[all.findIndex((d) => d.id === display.id)] || sources[0];
  if (!src) throw new Error('No screen could be captured.');
  return src.thumbnail;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Hide Cast's own window so it isn't in the shot; returns a function that restores it. */
async function getOutOfTheWay() {
  const was = mainWin && mainWin.isVisible() && !mainWin.isMinimized();
  if (was) { mainWin.hide(); await sleep(220); }
  return () => { if (was && mainWin) mainWin.show(); };
}

/**
 * A large countdown in the middle of the screen (hidden from captures), like the one before a
 * recording. Resolves when it reaches zero, or with false if the user pressed Esc / Cancel.
 */
let countdownWin = null;
function countdown(seconds) {
  if (!(seconds > 0)) return Promise.resolve(true);
  const d = cursorDisplay(), S = 260;
  const w = helperWindow({ width: S, height: S + 56, transparent: true, alwaysOnTop: true, focusable: true, title: 'Cast countdown' });
  countdownWin = w;
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
  const wa = d.workArea;
  w.setBounds({ x: Math.round(wa.x + (wa.width - S) / 2), y: Math.round(wa.y + (wa.height - S) / 2), width: S, height: S + 56 });
  w.loadURL(routeUrl(`countdown/${Math.round(seconds)}`));
  w.once('ready-to-show', () => w.showInactive());
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return; done = true;
      clearTimeout(t);
      if (countdownWin === w) countdownWin = null;
      if (!w.isDestroyed()) w.close();
      // give the window a moment to leave the screen before the shot
      setTimeout(() => resolve(ok), ok ? 180 : 0);
    };
    const t = setTimeout(() => finish(true), seconds * 1000);
    w.on('closed', () => finish(false));
    w.__cancel = () => finish(false);
  });
}

let capturing = false;
async function capture(mode, delay = 0) {
  if (capturing) return;
  capturing = true;
  const restore = await getOutOfTheWay();
  let sent = false;
  try {
    if (delay > 0 && !(await countdown(delay))) return;
    if (mode === 'monitor') {
      const img = await screenImage(cursorDisplay());
      send({ type: 'image', png: img.toPNG(), w: img.getSize().width, h: img.getSize().height });
      sent = true;
    } else {
      const res = await openOverlays('shot', null, null);
      if (res) {
        const img = res.image;
        const { width, height } = img.getSize();
        const r = { x: Math.round(res.rect.x * width), y: Math.round(res.rect.y * height), width: Math.round(res.rect.w * width), height: Math.round(res.rect.h * height) };
        const crop = img.crop(r);
        send({ type: 'image', png: crop.toPNG(), w: r.width, h: r.height });
        sent = true;
      }
    }
  } catch (e) {
    dialog.showErrorBox('Cast could not capture the screen', String(e && e.message || e));
  } finally {
    capturing = false;
    // The editor shows the window itself when "open in editor" is on.
    if (!sent || !settings.afterCapture.openEditor) restore();
  }
}

/** One frozen-desktop overlay per display; resolves with the picked rect (normalized to that display). */
async function openOverlays(mode, aspect, onlyDisplayId) {
  if (overlaySession) return null;
  const displays = onlyDisplayId ? [displayById(onlyDisplayId)] : screen.getAllDisplays();
  const shots = await Promise.all(displays.map(async (d) => ({ d, img: await screenImage(d) })));
  return new Promise((resolve) => {
    const windows = [];
    overlaySession = { resolve, windows };
    for (const { d, img } of shots) {
      const w = helperWindow({
        x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
        movable: false, enableLargerThanScreen: true, alwaysOnTop: true, backgroundColor: '#000000', focusable: true,
      });
      w.setAlwaysOnTop(true, 'screen-saver');
      w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      w.setBounds(d.bounds);
      const wcId = w.webContents.id;   // read now: webContents is gone once the window closes
      overlays.set(wcId, { image: `data:image/jpeg;base64,${img.toJPEG(93).toString('base64')}`, size: img.getSize(), mode, aspect, displayId: String(d.id), native: img });
      w.loadURL(routeUrl('overlay'));
      w.once('ready-to-show', () => { w.show(); w.focus(); });
      w.on('closed', () => {
        overlays.delete(wcId);
        // closed some other way (Alt+F4, display removed): end the session as cancelled
        if (overlaySession && overlaySession.windows.includes(w)) finishOverlay(wcId, null);
      });
      windows.push(w);
    }
  });
}
function finishOverlay(senderId, rect) {
  if (!overlaySession) return;
  const data = overlays.get(senderId);
  const { resolve, windows } = overlaySession;
  overlaySession = null;
  for (const w of windows) {
    if (w.isDestroyed()) continue;
    overlays.delete(w.webContents.id);
    w.close();
  }
  resolve(rect && data ? { rect, image: data.native, displayId: data.displayId } : null);
}

// ------------------------------------------------------------------ recording chrome
function showHud(displayId) {
  const d = displayId ? displayById(displayId) : cursorDisplay();
  const W = 400, H = 60;
  if (!hudWin || hudWin.isDestroyed()) {
    hudWin = helperWindow({ width: W, height: H, transparent: true, alwaysOnTop: true, focusable: true, title: 'Cast controls' });
    hudWin.setAlwaysOnTop(true, 'screen-saver');
    hudWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    hudWin.setContentProtection(true);   // keep the controls out of the recording
    hudWin.loadURL(routeUrl('hud'));
    hudWin.on('closed', () => { hudWin = null; });
  }
  const wa = d.workArea;
  hudWin.setBounds({ x: Math.round(wa.x + (wa.width - W) / 2), y: wa.y + 14, width: W, height: H });
  hudWin.showInactive();
}
function hideHud() { if (hudWin && !hudWin.isDestroyed()) hudWin.close(); hudWin = null; }

function showRegionFrame(region) {
  hideRegionFrame();
  if (!region) return;
  const d = displayById(region.displayId);
  const b = d.bounds, pad = 3;
  const r = { x: Math.round(b.x + region.x * b.width) - pad, y: Math.round(b.y + region.y * b.height) - pad, width: Math.round(region.w * b.width) + pad * 2, height: Math.round(region.h * b.height) + pad * 2 };
  frameWin = helperWindow({ ...r, transparent: true, focusable: false, alwaysOnTop: true, enableLargerThanScreen: true });
  frameWin.setIgnoreMouseEvents(true);
  frameWin.setAlwaysOnTop(true, 'screen-saver');
  frameWin.setContentProtection(true);
  frameWin.loadURL(`data:text/html,${encodeURIComponent(`<html><body style="margin:0;background:transparent;overflow:hidden"><div style="position:fixed;inset:0;border:2px dashed ${BRAND.gold};box-shadow:0 0 0 1px rgba(0,0,0,.35)"></div></body></html>`)}`);
  frameWin.once('ready-to-show', () => frameWin && frameWin.showInactive());
}
function hideRegionFrame() { if (frameWin && !frameWin.isDestroyed()) frameWin.close(); frameWin = null; }

/** The presenter's own webcam, floating on top while Cast's window is hidden for recording. */
let camWin = null;
let camKey = '';
function showCamBubble(cam, displayId) {
  const key = `${cam.id}|${cam.shape}`;
  if (camWin && !camWin.isDestroyed() && camKey === key) return;
  hideCamBubble();
  camKey = key;
  const d = displayId ? displayById(displayId) : cursorDisplay();
  const S = 180, wa = d.workArea;
  camWin = helperWindow({ width: S, height: S, transparent: true, alwaysOnTop: true, focusable: false, title: 'Cast webcam' });
  camWin.setAlwaysOnTop(true, 'screen-saver');
  camWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  camWin.setContentProtection(true);   // the webcam is recorded separately and placed in the editor
  camWin.setBounds({ x: wa.x + wa.width - S - 24, y: wa.y + wa.height - S - 24, width: S, height: S });
  camWin.loadURL(routeUrl(`cam/${encodeURIComponent(cam.shape)}/${encodeURIComponent(cam.id || 'default')}`));
  camWin.once('ready-to-show', () => camWin && !camWin.isDestroyed() && camWin.showInactive());
  camWin.on('closed', () => { camWin = null; camKey = ''; });
}
function hideCamBubble() { if (camWin && !camWin.isDestroyed()) camWin.close(); camWin = null; camKey = ''; }

let lastRegion = null;
let hiddenForRecording = false;
function onRecordingState(state) {
  const prev = recPhase;
  recPhase = state.phase;
  const active = recPhase !== 'idle';
  if (active) {
    if (state.region) lastRegion = state.region;
    showHud(state.region ? state.region.displayId : teleDisplay ? String(teleDisplay.id) : null);
    if (state.region && recPhase !== 'countdown') showRegionFrame(state.region); else if (!state.region) hideRegionFrame();
    if (mainWin && mainWin.isVisible()) { mainWin.hide(); hiddenForRecording = true; }
    if (state.cam) showCamBubble(state.cam, state.region ? state.region.displayId : teleDisplay ? String(teleDisplay.id) : null); else hideCamBubble();
  } else {
    hideHud(); hideRegionFrame(); hideCamBubble(); lastRegion = null;
    if (prev !== 'idle' && (hiddenForRecording || mainWin)) { showMain(); hiddenForRecording = false; }
  }
  if ((prev === 'recording' || prev === 'paused') !== (recPhase === 'recording' || recPhase === 'paused')) registerHotkeys();
  else refreshTrayMenu();
  if (tray) tray.setToolTip(recPhase === 'recording' ? 'Cast — recording' : recPhase === 'paused' ? 'Cast — paused' : 'Cast by ACEEN');
}

// ------------------------------------------------------------------ telemetry
let teleTimer = null;
let teleDisplay = null;
let teleTarget = null;    // webContents receiving events
let hook = null;
let hookStarted = false;
let keyNames = null;

function norm(p) {
  const b = teleDisplay.bounds;
  return { x: (p.x - b.x) / b.width, y: (p.y - b.y) / b.height };
}
function emit(ev) { if (teleTarget && !teleTarget.isDestroyed()) teleTarget.send('tele:event', ev); }
const MOD_NAME = process.platform === 'darwin' ? 'Meta' : process.platform === 'win32' ? 'Win' : 'Super';

function ensureHook() {
  if (hook || hookStarted === 'failed') return hook;
  try {
    const { uIOhook, UiohookKey } = require('uiohook-napi');
    keyNames = Object.fromEntries(Object.entries(UiohookKey).map(([n, c]) => [c, n]));
    hook = uIOhook;
    hook.on('mousedown', (e) => { if (teleDisplay) emit({ type: 'down', ...norm(screen.getCursorScreenPoint()), button: e.button }); });
    hook.on('mouseup', (e) => { if (teleDisplay) emit({ type: 'up', ...norm(screen.getCursorScreenPoint()), button: e.button }); });
    hook.on('keydown', (e) => {
      if (!teleTarget) return;
      let key = keyNames[e.keycode] || '';
      if (!key || /^(Ctrl|Alt|Shift|Meta)(Right)?$/.test(key)) return;
      if (key.length === 1) key = e.shiftKey ? key.toUpperCase() : key.toLowerCase();
      const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && MOD_NAME].filter(Boolean);
      emit({ type: 'key', key, mods });
    });
  } catch (e) {
    console.warn('Global input hook unavailable; clicks and keys will not be logged.', e && e.message);
    hookStarted = 'failed';
    hook = null;
  }
  return hook;
}

function startTelemetry(wc, displayId) {
  stopTelemetry();
  teleTarget = wc;
  teleDisplay = displayId ? displayById(displayId) : cursorDisplay();
  let last = null;
  teleTimer = setInterval(() => {
    const p = screen.getCursorScreenPoint();
    if (last && last.x === p.x && last.y === p.y) return;
    last = p;
    emit({ type: 'move', ...norm(p) });
  }, 1000 / 60);
  const h = ensureHook();
  if (h && !hookStarted) { try { h.start(); hookStarted = true; } catch (e) { console.warn('Input hook failed to start', e); hookStarted = 'failed'; } }
  return !!h;
}
function stopTelemetry() {
  if (teleTimer) clearInterval(teleTimer);
  teleTimer = null;
  teleTarget = null;
  teleDisplay = null;
  // The hook keeps running idle (cheap) so the next recording starts instantly; it emits nothing without a target.
}

// ------------------------------------------------------------------ files, clipboard, share
const toBuf = (x) => Buffer.from(x instanceof ArrayBuffer ? new Uint8Array(x) : x);
const safeName = (n) => String(n || 'Cast').replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Cast';
const subFolder = (folder) => (folder ? folder.split('/').filter(Boolean).slice(1).map(safeName).join(path.sep) : 'Recent');

async function uniquePath(p) {
  const { dir, name, ext } = path.parse(p);
  for (let i = 0; ; i++) {
    const c = i ? path.join(dir, `${name} (${i})${ext}`) : p;
    try { await fsp.access(c); } catch { return c; }
  }
}

function run(cmd, args) {
  return new Promise((resolve) => execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err) => resolve(!err)));
}

/** Puts a real file on the OS clipboard, so pasting into chat apps, mail or Explorer attaches it. */
async function copyFileToClipboard(data, name) {
  const dir = path.join(os.tmpdir(), 'Cast');
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, safeName(name));
  await fsp.writeFile(file, data);
  if (process.platform === 'win32') {
    const ps = `Set-Clipboard -LiteralPath '${file.replace(/'/g, "''")}'`;
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps]);
  }
  if (process.platform === 'darwin') {
    return run('osascript', ['-e', `set the clipboard to (POSIX file "${file.replace(/"/g, '\\"')}")`]);
  }
  clipboard.writeBuffer('text/uri-list', Buffer.from(`file://${file}\r\n`));
  clipboard.writeBuffer('x-special/gnome-copied-files', Buffer.from(`copy\nfile://${file}`));
  return true;
}

// ------------------------------------------------------------------ IPC
function ipc() {
  ipcMain.on('app:info', (e) => { e.returnValue = { version: app.getVersion(), platform: process.platform, link: LINK }; });

  ipcMain.handle('sources:list', async (_e, kinds) => {
    const types = (kinds && kinds.length ? kinds : ['screen', 'window']);
    const sources = await desktopCapturer.getSources({ types, thumbnailSize: { width: 480, height: 270 }, fetchWindowIcons: true });
    const own = new Set(BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()));
    const displays = screen.getAllDisplays();
    return sources
      .filter((s) => !own.has(s.id) || (mainWin && s.id === mainWin.getMediaSourceId()))
      .filter((s) => s.name !== 'Cast controls')
      .map((s, i) => ({
        id: s.id,
        name: s.id.startsWith('screen') ? (displays.length > 1 ? `Screen ${i + 1}${s.display_id && String(screen.getPrimaryDisplay().id) === s.display_id ? ' (main)' : ''}` : 'Entire screen') : s.name,
        kind: s.id.startsWith('screen') ? 'screen' : 'window',
        thumbnail: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
        displayId: s.display_id || undefined,
        appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
      }));
  });

  let pending = null;
  ipcMain.handle('sources:select', (_e, id, audio) => { pending = { id, audio: !!audio }; });
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {
    const sel = pending;
    pending = null;
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
      const src = (sel && sources.find((s) => s.id === sel.id)) || sources.find((s) => s.display_id === String(cursorDisplay().id)) || sources[0];
      if (!src) { callback({}); return; }
      const audio = sel && sel.audio && process.platform === 'win32' ? 'loopback' : undefined;
      callback(audio ? { video: src, audio } : { video: src });
    } catch { callback({}); }
  });

  ipcMain.handle('screen:cursorDisplay', () => String(cursorDisplay().id));
  ipcMain.handle('region:pick', async (_e, displayId, aspect) => {
    const restore = await getOutOfTheWay();
    const res = await openOverlays('record', aspect || null, displayId);
    if (!res) restore();
    return res ? res.rect : null;
  });

  ipcMain.handle('tele:start', (e, displayId) => startTelemetry(e.sender, displayId));
  ipcMain.handle('tele:stop', () => stopTelemetry());
  ipcMain.on('rec:state', (_e, state) => onRecordingState(state || { phase: 'idle' }));

  ipcMain.handle('clip:image', (_e, png) => { clipboard.writeImage(nativeImage.createFromBuffer(toBuf(png))); });
  ipcMain.handle('clip:file', (_e, data, name) => copyFileToClipboard(toBuf(data), name));

  ipcMain.handle('file:save', async (e, data, name, folder, ask) => {
    const dir = path.join(settings.saveFolder, subFolder(folder));
    await fsp.mkdir(dir, { recursive: true });
    let target = path.join(dir, safeName(name));
    if (ask) {
      const ext = path.extname(target).slice(1);
      const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
        defaultPath: target, filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [],
      });
      if (r.canceled || !r.filePath) return null;
      target = r.filePath;
    } else target = await uniquePath(target);
    await fsp.writeFile(target, toBuf(data));
    return target;
  });

  if (LINK) {
    ipcMain.handle('share', async (e, data, type, name) =>
      shareMod.share(settings.share, secrets(), toBuf(data), type, name, (p) => { if (!e.sender.isDestroyed()) e.sender.send('share:progress', p); }));
    ipcMain.handle('share:test', (_e, patch) => shareMod.test(shareMod.applyPatch(settings.share, patch, secrets()), secrets()));
    ipcMain.handle('share:cloudFolders', () => shareMod.cloudFolders());
  }
  ipcMain.handle('dialog:file', async (e, current) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath: current || path.join(os.homedir(), '.ssh'), properties: ['openFile', 'showHiddenFiles'] });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle('pin', async (_e, png, w, h, name) => {
    const d = cursorDisplay();
    const sf = d.scaleFactor || 1;
    let cw = w / sf, ch = h / sf;
    const k = Math.min(1, (d.workArea.width * 0.7) / cw, (d.workArea.height * 0.7) / ch);
    cw = Math.max(120, Math.round(cw * k)); ch = Math.max(80, Math.round(ch * k));
    const p = screen.getCursorScreenPoint();
    const win = helperWindow({
      width: cw, height: ch, x: Math.round(Math.min(p.x + 12, d.workArea.x + d.workArea.width - cw)), y: Math.round(Math.min(p.y + 12, d.workArea.y + d.workArea.height - ch)),
      resizable: true, alwaysOnTop: true, backgroundColor: BRAND.deep, title: `Pinned — ${name}`, minWidth: 80, minHeight: 60,
    });
    win.setAlwaysOnTop(true, 'floating');
    win.setAspectRatio(w / h);
    pins.set(win.webContents.id, { url: `data:image/png;base64,${toBuf(png).toString('base64')}`, name, w, h });
    const id = win.webContents.id;
    win.on('closed', () => pins.delete(id));
    win.loadURL(routeUrl('pin'));
    win.once('ready-to-show', () => win.show());
  });
  ipcMain.handle('pin:init', (e) => pins.get(e.sender.id));

  ipcMain.handle('overlay:init', (e) => {
    const o = overlays.get(e.sender.id);
    return o ? { image: o.image, w: o.size.width, h: o.size.height, mode: o.mode, aspect: o.aspect } : null;
  });
  ipcMain.on('overlay:done', (e, rect) => finishOverlay(e.sender.id, rect));

  ipcMain.handle('capture', (_e, mode, delay) => capture(mode, delay));
  ipcMain.handle('countdown', (_e, seconds) => countdown(Number(seconds) || 0));
  ipcMain.on('countdown:cancel', () => { if (countdownWin && countdownWin.__cancel) countdownWin.__cancel(); });

  ipcMain.handle('settings:get', () => publicSettings());
  ipcMain.handle('settings:set', (_e, patch) => {
    const before = JSON.parse(JSON.stringify(settings));
    settings = {
      ...settings, ...patch,
      hotkeys: { ...settings.hotkeys, ...(patch.hotkeys || {}) },
      afterCapture: { ...settings.afterCapture, ...(patch.afterCapture || {}) },
      share: LINK ? shareMod.applyPatch(settings.share, patch.share, secrets()) : settings.share,
    };
    const changed = Object.keys(patch.hotkeys || {});
    const failed = registerHotkeys().filter((f) => changed.some((k) => f.endsWith(`(${k})`)));
    if (failed.length) {
      settings = before;
      registerHotkeys();
      throw new Error(`Another app is already using ${failed.join(', ')}. Pick a different shortcut.`);
    }
    if (patch.launchAtLogin !== undefined && app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!patch.launchAtLogin, args: ['--hidden'] });
    saveSettings();
    return publicSettings();
  });

  ipcMain.handle('dialog:folder', async (e, current) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.on('shell:show', (_e, p) => { if (typeof p === 'string' && path.isAbsolute(p)) shell.showItemInFolder(p); });
  ipcMain.on('win', (e, action) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (action === 'show') showMain();
    else if (action === 'hide') w && w.hide();
    else if (action === 'minimize') w && w.minimize();
    else if (action === 'close') w && w.close();   // same path as the title-bar close button
  });
}

// ------------------------------------------------------------------ lifecycle
app.on('second-instance', () => showMain());
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  try { if (hook && hookStarted === true) hook.stop(); } catch { /* ignore */ }
});
app.on('window-all-closed', () => { if (!settings.closeToTray && process.platform !== 'darwin') app.quit(); });
app.on('activate', () => showMain());

app.whenReady().then(() => {
  loadSettings();
  serveApp();
  const ses = session.defaultSession;
  const ours = (url) => (url || '').startsWith('cast://') || (DEV_URL && (url || '').startsWith(DEV_URL));
  ses.setPermissionRequestHandler((wc, _perm, cb, details) => cb(ours(details.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((_wc, _perm, origin) => ours(origin));
  ipc();
  buildAppMenu();
  createMainWindow();
  if (!process.env.CAST_NO_TRAY) buildTray();   // CAST_NO_TRAY: headless tests (no status area)
  const failed = registerHotkeys();
  if (failed.length) {
    mainWin.webContents.once('did-finish-load', () => mainWin.webContents.send('command', { type: 'settings' }));
    console.warn('Hotkeys in use by another app:', failed.join(', '));
  }
});
