import { useCallback, useEffect, useState } from 'react';
import { Header } from './components/Header';
import { Home } from './components/Home';
import { Annotator } from './components/Annotator';
import { Recorder } from './components/Recorder';
import { Polish } from './components/Polish';
import { RegionSelector } from './components/RegionSelector';
import { About, Splash } from './components/About';
import { SecureBanner } from './components/SecureBanner';
import { Pins } from './components/Pins';
import { Hud } from './components/Hud';
import { CamBubble, CountdownView, Overlay, PinView } from './components/DesktopViews';
import { SettingsModal } from './components/Settings';
import { SourcePicker } from './components/SourcePicker';
import { desktop, type DesktopSource } from './lib/desktop';
import { copyImage } from './lib/share';
import { useToast } from './components/ui';
import { getDisplay, grabFrame, stopStream, type CaptureMode } from './lib/capture';
import { db, folders } from './lib/db';
import type { ScreenshotItem } from './lib/types';
import { canvasToBlob, makeThumb, sleep, stamp, uid } from './lib/util';

export type Route = { name: 'home' } | { name: 'annotate'; id: string } | { name: 'record' } | { name: 'polish'; id: string } | { name: 'hud' } | { name: 'overlay' } | { name: 'pin' }
  | { name: 'cam'; shape: string; camId: string } | { name: 'countdown'; seconds: number };

function parseHash(): Route {
  const [, name, id, extra] = location.hash.replace(/^#/, '').split('/');
  if (name === 'cam') return { name, shape: decodeURIComponent(id ?? 'circle'), camId: decodeURIComponent(extra ?? '') };
  if (name === 'countdown') return { name, seconds: Number(id) || 3 };
  if (name === 'annotate' && id) return { name, id };
  if (name === 'polish' && id) return { name, id };
  if (name === 'record' || name === 'hud' || name === 'overlay' || name === 'pin') return { name };
  return { name: 'home' };
}

export function go(r: Route) {
  if (r.name === 'cam' || r.name === 'countdown') return;   // helper windows only, opened by the desktop app
  location.hash = r.name === 'home' ? '/' : `/${r.name}${'id' in r ? `/${r.id}` : ''}`;
}

export type ShotMode = 'region' | 'monitor' | 'window';

export async function saveScreenshot(canvas: HTMLCanvasElement | HTMLImageElement | ImageBitmap, w: number, h: number, name?: string) {
  const id = uid();
  let c: HTMLCanvasElement;
  if (canvas instanceof HTMLCanvasElement) c = canvas;
  else { c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d')!.drawImage(canvas, 0, 0); }
  const blob = await canvasToBlob(c, 'image/png');
  const item: ScreenshotItem = { id, kind: 'screenshot', folder: await folders.getDefault(), name: name ?? `Screenshot ${stamp()}`, createdAt: Date.now(), width: w, height: h, thumb: await makeThumb(c, w, h) };
  await db.putBlob(`${id}:image`, blob);
  await db.putItem(item);
  return id;
}

if (desktop) document.documentElement.classList.add('is-desktop', desktop.platform === 'win32' ? 'is-win' : desktop.platform === 'darwin' ? 'is-mac' : 'is-linux');

/** Grab one frame of a desktop window at native resolution (desktop app). */
async function grabWindow(src: DesktopSource): Promise<HTMLCanvasElement> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: src.id } } as unknown as MediaTrackConstraints });
  try { return await grabFrame(stream); } finally { stopStream(stream); }
}

export default function App() {
  const route0 = parseHash();
  if (route0.name === 'hud') return <Hud />;
  if (route0.name === 'overlay') return <Overlay />;
  if (route0.name === 'pin') return <PinView />;
  if (route0.name === 'cam') return <CamBubble shape={route0.shape} camId={route0.camId} />;
  if (route0.name === 'countdown') return <CountdownView seconds={route0.seconds} />;
  return <MainApp />;
}

function MainApp() {
  const [route, setRoute] = useState<Route>(parseHash);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [winPicker, setWinPicker] = useState<((s: DesktopSource | null) => void) | null>(null);
  const [about, setAbout] = useState(false);
  const [splash, setSplash] = useState(() => !sessionStorage.getItem('cast.splash'));
  const [region, setRegion] = useState<HTMLCanvasElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [shotCount, setShotCount] = useState<number | null>(null);
  const toast = useToast();

  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(() => {
    if (!splash) return;
    sessionStorage.setItem('cast.splash', '1');
    const t = setTimeout(() => setSplash(false), 1500);
    return () => clearTimeout(t);
  }, [splash]);

  const takeScreenshot = useCallback(async (mode: ShotMode, delay = 0) => {
    if (busy) return;
    if (desktop && mode !== 'window') { await desktop.capture(mode, delay); return; }
    setBusy(true);
    let stream: MediaStream | null = null;
    try {
      if (desktop) {
        const src = await new Promise<DesktopSource | null>((res) => setWinPicker(() => res));
        setWinPicker(null);
        if (!src) return;
        if (delay > 0 && !(await desktop.countdown(delay))) return;
        const frame = await grabWindow(src);
        await afterDesktopShot(await saveScreenshot(frame, frame.width, frame.height), frame);
        return;
      }
      const cm: CaptureMode = mode === 'window' ? 'window' : 'monitor';
      stream = await getDisplay({ mode: cm, fps: 30 });
      if (delay > 0) {
        for (let i = delay; i > 0; i--) { setShotCount(i); await sleep(1000); }
        setShotCount(null);
        await sleep(200);   // let the countdown leave the screen
      }
      const frame = await grabFrame(stream);
      stopStream(stream);
      stream = null;
      if (mode === 'region') { setRegion(frame); return; }
      const id = await saveScreenshot(frame, frame.width, frame.height);
      go({ name: 'annotate', id });
    } catch (e) {
      const err = e as Error;
      if (err.name !== 'NotAllowedError' && err.name !== 'AbortError') toast('error', err.message);
    } finally {
      stopStream(stream);
      setShotCount(null);
      setBusy(false);
    }
  }, [busy, toast]);

  // Desktop app: after-capture actions for native screenshots
  const afterDesktopShot = useCallback(async (id: string, c: HTMLCanvasElement) => {
    if (!desktop) return;
    const prefs = (await desktop.getSettings()).afterCapture;
    const png = await canvasToBlob(c, 'image/png');
    if (prefs.copy) await copyImage(png).catch(() => {});
    if (prefs.save) { const it = await db.getItem(id); await desktop.saveFile(await png.arrayBuffer(), `${it?.name ?? 'Screenshot'}.png`, it?.folder, false); }
    if (prefs.openEditor) { go({ name: 'annotate', id }); desktop.window('show'); }
    else toast('success', prefs.copy ? 'Screenshot copied and saved to Home.' : 'Screenshot saved to Home.');
  }, [toast]);

  // Desktop app: commands from the tray, global hotkeys and helper windows
  useEffect(() => {
    if (!desktop) return;
    return desktop.onCommand(async (c) => {
      if (c.type === 'navigate') location.hash = c.route;
      else if (c.type === 'settings') { desktop!.window('show'); setSettingsOpen(true); }
      else if (c.type === 'shot') takeScreenshot(c.mode);
      else if (c.type === 'record' && c.action === 'toggle' && parseHash().name !== 'record') { sessionStorage.setItem('cast.autostart', '1'); go({ name: 'record' }); }
      else if (c.type === 'image') {
        const bmp = await createImageBitmap(new Blob([c.png], { type: 'image/png' }));
        const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
        cv.getContext('2d')!.drawImage(bmp, 0, 0);
        await afterDesktopShot(await saveScreenshot(cv, cv.width, cv.height), cv);
      }
    });
  }, [takeScreenshot, afterDesktopShot]);

  // In-app shortcuts (global OS hotkeys come from the desktop app or the helper)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (k === 's' || e.code === 'KeyS') { e.preventDefault(); takeScreenshot('region'); }
      else if (k === 'f' || e.code === 'KeyF') { e.preventDefault(); takeScreenshot('monitor'); }
      else if (k === 'w' || e.code === 'KeyW') { e.preventDefault(); takeScreenshot('window'); }
      else if (k === 'r' || e.code === 'KeyR') { e.preventDefault(); go({ name: 'record' }); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [takeScreenshot]);

  const onRegion = async (rect: { x: number; y: number; w: number; h: number } | null) => {
    const src = region;
    setRegion(null);
    if (!src || !rect) return;
    const c = document.createElement('canvas');
    c.width = rect.w; c.height = rect.h;
    c.getContext('2d')!.drawImage(src, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
    const id = await saveScreenshot(c, rect.w, rect.h);
    go({ name: 'annotate', id });
  };

  return (
    <div className="flex h-full flex-col">
      <Header route={route} onAbout={() => setAbout(true)} onSettings={() => setSettingsOpen(true)} />
      <SecureBanner />
      <main className="relative min-h-0 flex-1">
        {route.name === 'home' && <Home onShot={takeScreenshot} busy={busy} />}
        {route.name === 'annotate' && <Annotator key={route.id} id={route.id} />}
        {route.name === 'record' && <Recorder />}
        {route.name === 'polish' && <Polish key={route.id} id={route.id} />}
      </main>
      {region && <RegionSelector image={region} onDone={onRegion} />}
      <About open={about} onClose={() => setAbout(false)} />
      {desktop && <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />}
      {winPicker && <SourcePicker kinds={['window']} onDone={(src) => winPicker(src)} />}
      <Pins />
      {shotCount !== null && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-teal-900/80 text-white" role="status">
          <span key={shotCount} className="count-pop text-[9rem] font-black leading-none text-gold">{shotCount}</span>
          <p className="text-teal-100">Screenshot in {shotCount}… set up your screen.</p>
        </div>
      )}
      {splash && <Splash />}
    </div>
  );
}
