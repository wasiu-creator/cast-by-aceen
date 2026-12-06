import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AppWindow, Crop, Mic, MicOff, Monitor, MousePointerClick, Pause, PictureInPicture2, Play, Square, Timer, Trash2,
  Volume2, VolumeX, Video, Plug, Loader2,
} from 'lucide-react';
import { go } from '../App';
import { db, folders } from '../lib/db';
import {
  captureSupport, cursorCaptured as isCursorCaptured, getDisplay, grabFrame, levelMeter, listDevices, pickRecorderMime, stopStream, surfaceOf,
} from '../lib/capture';
import { bridge, TelemetryRecorder, type BridgeStatus } from '../lib/telemetry';
import { probe, remux, videoThumb } from '../lib/media';
import { defaultEdits } from '../lib/project';
import type { CamShape, NRect, RecordingProject, Surface } from '../lib/types';
import { fmtTime, safeCamOffset, sleep, stamp, uid } from '../lib/util';
import { RegionSelector } from './RegionSelector';
import { SourcePicker } from './SourcePicker';
import { desktop, type DesktopSource } from '../lib/desktop';
import { hudChannel, type HudCommand, type HudState } from '../lib/hud';
import { Button, Meter, Modal, Segmented, Toggle, askConfirm, useToast } from './ui';

type Source = 'monitor' | 'window' | 'region';
type Preset = 'native' | '1920x1080' | '1280x720';
interface Settings {
  source: Source; preset: Preset; fps: 30 | 60;
  mic: boolean; micId: string; sys: boolean;
  cam: boolean; camId: string; camShape: CamShape;
  countdown: boolean;
  popout: boolean;
}
const DEFAULTS: Settings = { source: 'monitor', preset: 'native', fps: 30, mic: true, micId: '', sys: false, cam: false, camId: '', camShape: 'circle', countdown: true, popout: true };
const loadSettings = (): Settings => ({ ...DEFAULTS, ...JSON.parse(localStorage.getItem('cast.rec') ?? '{}') });

type Phase = 'setup' | 'region' | 'countdown' | 'recording' | 'processing';

/**
 * Open the webcam. Windows reports "Device in use" (NotReadableError) when another app
 * holds the camera — or briefly while a previous stream is still being released — so we
 * retry a few times, the last tries without resolution hints (some drivers refuse 720p).
 */
async function openCamera(camId: string, alive: () => boolean): Promise<MediaStream> {
  const device = camId ? { deviceId: { exact: camId } } : {};
  const tries: MediaTrackConstraints[] = [
    { ...device, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    { ...device, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    { ...device },
    camId ? {} : { ...device },   // saved camera gone? fall back to the default one
  ];
  let last: unknown;
  for (let i = 0; i < tries.length; i++) {
    if (!alive()) throw new Error('cancelled');
    try {
      return await navigator.mediaDevices.getUserMedia({ video: tries[i] });
    } catch (e) {
      last = e;
      const name = (e as DOMException).name;
      if (name === 'NotAllowedError' || name === 'SecurityError') break;   // retrying won't help
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw last;
}

function cameraErrorText(e: Error) {
  const name = (e as DOMException).name;
  if (name === 'NotReadableError' || /in use|could not start/i.test(e.message))
    return 'Camera is busy — another app is using it (Teams, Zoom, the Camera app, or Cast open in a browser tab). Close it and try again.';
  if (name === 'NotAllowedError')
    return 'Camera access is blocked. On Windows: Settings → Privacy & security → Camera → allow desktop apps.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera found. Plug one in and try again.';
  return `Camera unavailable: ${e.message}`;
}

export function Recorder() {
  const [st, setSt] = useState<Settings>(loadSettings);
  const [phase, setPhase] = useState<Phase>('setup');
  const [devices, setDevices] = useState<{ mics: MediaDeviceInfo[]; cams: MediaDeviceInfo[] }>({ mics: [], cams: [] });
  const [micLevel, setMicLevel] = useState(0);
  const [sysLevel, setSysLevel] = useState(0);
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const [camStream, setCamStream] = useState<MediaStream | null>(null);
  const [count, setCount] = useState(3);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [clicks, setClicks] = useState(0);
  const [regionFrame, setRegionFrame] = useState<HTMLCanvasElement | null>(null);
  const [bstatus, setBstatus] = useState<BridgeStatus>(bridge.status);
  const [helpOpen, setHelpOpen] = useState(false);
  const [progress, setProgress] = useState('');
  const [pipWin, setPipWin] = useState<Window | null>(null);
  const [picker, setPicker] = useState<{ kinds: ('screen' | 'window')[]; resolve: (s: DesktopSource | null) => void } | null>(null);
  const teleOn = !!desktop || bstatus === 'connected';
  const toast = useToast();
  const support = captureSupport();

  const r = useRef<{
    display?: MediaStream; audioCtx?: AudioContext; rec?: MediaRecorder; camRec?: MediaRecorder;
    chunks: Blob[]; camChunks: Blob[]; tele: TelemetryRecorder; crop?: NRect; surface: Surface;
    startPerf: number; camOffset: number; pausedMs: number; pauseAt: number | null; cancelled: boolean; cursor: boolean;
    regionResolve?: (r: NRect | null) => void; stopMeters: (() => void)[]; pip?: Window | null;
    displayId?: string | null;
  }>({ chunks: [], camChunks: [], tele: new TelemetryRecorder(), surface: 'monitor', startPerf: 0, camOffset: 0, pausedMs: 0, pauseAt: null, cancelled: false, cursor: true, stopMeters: [] });

  useEffect(() => { localStorage.setItem('cast.rec', JSON.stringify(st)); }, [st]);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSt((s) => ({ ...s, [k]: v }));

  // Telemetry helper connection (the desktop app has telemetry built in)
  useEffect(() => {
    if (desktop) return;
    bridge.start();
    const off = bridge.onStatus(setBstatus);
    return () => { off(); };
  }, []);

  // Microphone preview + meter
  useEffect(() => {
    if (!st.mic || !support.user) { setMicStream(null); return; }
    let s: MediaStream | null = null;
    let stopMeter = () => {};
    let alive = true;
    navigator.mediaDevices.getUserMedia({ audio: st.micId ? { deviceId: { exact: st.micId }, echoCancellation: true, noiseSuppression: true } : { echoCancellation: true, noiseSuppression: true } })
      .then(async (stream) => {
        if (!alive) { stopStream(stream); return; }
        s = stream; setMicStream(stream);
        setDevices(await listDevices());
        const ctx = new AudioContext();
        const stop = levelMeter(ctx, stream, setMicLevel);
        stopMeter = () => { stop(); ctx.close(); };
      })
      .catch((e) => { toast('error', `Microphone unavailable: ${e.message}`); set('mic', false); });
    return () => { alive = false; stopMeter(); stopStream(s); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.mic, st.micId]);

  // Webcam preview
  useEffect(() => {
    if (!st.cam || !support.user) { setCamStream(null); return; }
    let s: MediaStream | null = null;
    let alive = true;
    openCamera(st.camId, () => alive)
      .then(async (stream) => { if (!alive) { stopStream(stream); return; } s = stream; setCamStream(stream); setDevices(await listDevices()); })
      .catch((e: Error) => {
        if (!alive) return;
        set('cam', false);
        toast('error', cameraErrorText(e), { label: 'Try again', run: () => set('cam', true) });
      });
    return () => { alive = false; stopStream(s); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.cam, st.camId]);

  useEffect(() => { listDevices().then(setDevices); }, []);

  // Recording clock
  useEffect(() => {
    if (phase !== 'recording') return;
    const t = setInterval(() => {
      const x = r.current;
      const now = x.pauseAt ?? performance.now();
      setElapsed((now - x.startPerf - x.pausedMs) / 1000);
    }, 200);
    return () => clearInterval(t);
  }, [phase]);

  // Desktop: mirror state to the floating HUD window, take its commands and global hotkeys.
  const cmdRef = useRef<(c: HudCommand) => void>(() => {});
  cmdRef.current = (c) => {
    if (c === 'stop') { if (r.current.rec) stop(); else if (phase === 'countdown') cancelSetup(); }
    else if (c === 'toggle') { if (r.current.rec) stop(); else if (phase === 'setup') start(true); }
    else if (c === 'pause') togglePause();
    else if (c === 'cancel') { if (r.current.rec) stop(true); else cancelSetup(); }
    else if (c === 'mark' && r.current.rec) { r.current.tele.mark(); toast('info', 'Zoom point marked'); }
  };
  useEffect(() => {
    if (!desktop) return;
    const ch = hudChannel();
    ch.onmessage = (e) => { if (e.data?.cmd) cmdRef.current(e.data.cmd as HudCommand); };
    const off = desktop.onCommand((c) => { if (c.type === 'record') cmdRef.current(c.action); });
    // Started from the global hotkey: give the mic/webcam streams a moment to open first.
    if (sessionStorage.getItem('cast.autostart')) { sessionStorage.removeItem('cast.autostart'); setTimeout(() => cmdRef.current('toggle'), 1200); }
    return () => { off(); ch.close(); };
  }, []);
  useEffect(() => {
    if (!desktop) return;
    const x = r.current;
    const ph = phase === 'recording' ? (paused ? 'paused' : 'recording') : phase === 'countdown' ? 'countdown' : 'idle';
    desktop.recordingState({
      phase: ph,
      region: ph !== 'idle' && x.crop && x.displayId ? { displayId: x.displayId, ...x.crop } : null,
      // Cast's window hides while recording, so the desktop app floats the webcam for the presenter
      cam: ph !== 'idle' && st.cam && camStream ? { id: st.camId || (camStream.getVideoTracks()[0]?.getSettings().deviceId ?? ''), shape: st.camShape } : null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, paused]);
  useEffect(() => {
    if (!desktop || (phase !== 'recording' && phase !== 'countdown')) return;
    const ch = hudChannel();
    const msg: HudState = { phase: phase === 'countdown' ? 'countdown' : paused ? 'paused' : 'recording', elapsed, count, clicks, mic: st.mic ? micLevel : -1 };
    ch.postMessage(msg);
    ch.close();
  }, [phase, paused, elapsed, count, clicks, micLevel, st.mic]);

  const presetSize = st.preset === 'native' ? null : st.preset.split('x').map(Number) as [number, number];

  const pickSource = (kinds: ('screen' | 'window')[]) => new Promise<DesktopSource | null>((resolve) => setPicker({ kinds, resolve }));

  /** `quick` (from the global hotkey) records the display under the cursor without asking. */
  async function start(quick = false) {
    const x = r.current;
    if (x.rec || phase !== 'setup') return;
    x.cancelled = false;
    x.chunks = []; x.camChunks = []; x.pausedMs = 0; x.pauseAt = null; x.crop = undefined; x.displayId = null;
    // Open the always-on-top controls first, while the click still counts as a user gesture.
    if (!desktop && st.popout && !r.current.pip) await popOut(true);
    let display: MediaStream;
    try {
      if (desktop) {
        let src: DesktopSource | null | undefined;
        if (st.source === 'region' || quick || st.source === 'monitor') {
          const screens = await desktop.getSources(['screen']);
          const under = await desktop.cursorDisplayId();
          if (st.source === 'monitor' && !quick && screens.length > 1) src = await pickSource(['screen']);
          else src = screens.find((sc) => sc.displayId === under) ?? screens[0];
          if (src && st.source === 'region' && !quick) {
            const crop = await desktop.pickRegion(src.displayId!, st.preset === 'native' ? null : 16 / 9);
            if (!crop) { cancelSetup(); return; }
            x.crop = crop;
          }
        } else src = await pickSource(['window']);
        if (!src) { cancelSetup(); return; }
        x.displayId = src.kind === 'screen' ? src.displayId ?? null : null;
        x.surface = src.kind === 'window' ? 'window' : 'monitor';
        await desktop.selectSource(src.id, st.sys);
      }
      display = await getDisplay({
        mode: st.source === 'window' ? 'window' : 'monitor',
        fps: st.fps,
        width: st.source !== 'region' ? presetSize?.[0] : undefined,
        height: st.source !== 'region' ? presetSize?.[1] : undefined,
        systemAudio: st.sys,
        hideCursor: !desktop && bstatus === 'connected',
      });
    } catch (e) {
      const err = e as Error;
      if (err.name !== 'NotAllowedError' && err.name !== 'AbortError') toast('error', err.message);
      cancelSetup();
      return;
    }
    x.display = display;
    if (!desktop) x.surface = (surfaceOf(display) as Surface) ?? 'monitor';
    x.cursor = isCursorCaptured(display);
    display.getVideoTracks()[0].addEventListener('ended', () => { if (x.rec?.state === 'recording' || x.rec?.state === 'paused') stop(); else cancelSetup(); });
    if (st.sys && !display.getAudioTracks().length) toast('info', desktop ? 'System audio isn’t available for this source.' : 'No system audio was shared. Tick “Share audio” in the picker (whole screen or a tab).');

    if (st.source === 'region' && !desktop) {
      const frame = await grabFrame(display);
      setRegionFrame(frame);
      setPhase('region');
      const crop = await new Promise<NRect | null>((res) => { x.regionResolve = res; });
      setRegionFrame(null);
      if (!crop) { cancelSetup(); return; }
      x.crop = crop;
    }

    if (st.countdown) {
      setPhase('countdown');
      for (let i = 3; i > 0; i--) { setCount(i); await sleep(1000); if (x.cancelled) return; }
    }
    begin();
  }

  function cancelSetup() {
    const x = r.current;
    x.cancelled = true;
    stopStream(x.display);
    x.display = undefined;
    x.pip?.close(); x.pip = null; setPipWin(null);
    setPhase('setup');
  }

  function begin() {
    const x = r.current;
    const display = x.display!;
    const ctx = new AudioContext();
    x.audioCtx = ctx;
    const dest = ctx.createMediaStreamDestination();
    let audio = false;
    x.stopMeters = [];
    if (micStream && st.mic) { ctx.createMediaStreamSource(micStream).connect(dest); audio = true; }
    if (display.getAudioTracks().length) {
      const sysStream = new MediaStream(display.getAudioTracks());
      ctx.createMediaStreamSource(sysStream).connect(dest);
      x.stopMeters.push(levelMeter(ctx, sysStream, setSysLevel));
      audio = true;
    }
    const tracks = [...display.getVideoTracks(), ...(audio ? dest.stream.getAudioTracks() : [])];
    const stream = new MediaStream(tracks);
    const settings = display.getVideoTracks()[0].getSettings();
    const px = (settings.width ?? 1920) * (settings.height ?? 1080);
    const mimeType = pickRecorderMime();
    const rec = new MediaRecorder(stream, { mimeType: mimeType || undefined, videoBitsPerSecond: Math.min(40e6, Math.max(5e6, px * st.fps * 0.14)), audioBitsPerSecond: 160_000 });
    x.rec = rec;
    rec.ondataavailable = (e) => { if (e.data.size) x.chunks.push(e.data); };
    // Both start events are async and may fire in either order, so the webcam
    // offset is computed once both clocks are known (it used to read a stale start).
    let screenAt = 0, camAt = 0;
    x.camOffset = 0;
    const syncOffset = () => { if (screenAt && camAt) x.camOffset = safeCamOffset((camAt - screenAt) / 1000); };
    rec.onstart = () => {
      screenAt = performance.now();
      x.startPerf = screenAt;
      syncOffset();
      if (desktop && x.surface !== 'window') void desktop.telemetryStart(x.displayId ?? null);
      x.tele.start();
      x.tele.onClick = () => setClicks((c) => c + 1);
      x.tele.onHotkey = (a) => { if (a === 'stop') stop(); else if (a === 'pause') togglePause(); else if (a === 'mark') { x.tele.mark(); toast('info', 'Zoom point marked'); } };
    };
    rec.start(1000);
    if (camStream && st.cam) {
      const camRec = new MediaRecorder(camStream, { mimeType: mimeType.startsWith('video/webm') ? 'video/webm' : undefined, videoBitsPerSecond: 3e6 });
      x.camRec = camRec;
      camRec.ondataavailable = (e) => { if (e.data.size) x.camChunks.push(e.data); };
      camRec.onstart = () => { camAt = performance.now(); syncOffset(); };
      camRec.start(1000);
    }
    setClicks(0); setElapsed(0); setPaused(false);
    setPhase('recording');
  }

  function togglePause() {
    const x = r.current;
    if (!x.rec) return;
    if (x.rec.state === 'recording') {
      x.rec.pause(); x.camRec?.pause(); x.tele.pause(); x.pauseAt = performance.now(); setPaused(true);
    } else if (x.rec.state === 'paused') {
      x.rec.resume(); x.camRec?.resume(); x.tele.resume();
      if (x.pauseAt) x.pausedMs += performance.now() - x.pauseAt;
      x.pauseAt = null; setPaused(false);
    }
  }

  async function stop(discard = false) {
    const x = r.current;
    const rec = x.rec;
    if (!rec || rec.state === 'inactive') return;
    const done = new Promise<void>((res) => { rec.onstop = () => res(); });
    const camDone = x.camRec && x.camRec.state !== 'inactive' ? new Promise<void>((res) => { x.camRec!.onstop = () => res(); }) : Promise.resolve();
    rec.stop(); x.camRec?.stop();
    const telemetry = x.tele.stop();
    await Promise.all([done, camDone]);
    x.stopMeters.forEach((f) => f());
    stopStream(x.display);
    x.audioCtx?.close();
    x.pip?.close(); x.pip = null; setPipWin(null);
    x.rec = undefined; x.camRec = undefined;
    if (discard) { setPhase('setup'); toast('info', 'Recording discarded.'); return; }

    setPhase('processing');
    try {
      setProgress('Finalizing video…');
      const raw = new Blob(x.chunks, { type: x.chunks[0]?.type || 'video/webm' });
      const screen = await remux(raw);
      const info = await probe(screen);
      let cam: Blob | null = null;
      if (x.camChunks.length) { setProgress('Finalizing webcam…'); cam = await remux(new Blob(x.camChunks, { type: x.camChunks[0].type || 'video/webm' })); }
      setProgress('Building auto-zoom…');
      const id = uid();
      const project: RecordingProject = {
        id, kind: 'recording', folder: await folders.getDefault(), name: `Recording ${stamp()}`, createdAt: Date.now(),
        duration: info.duration, width: info.width, height: info.height, fps: st.fps,
        surface: st.source === 'region' ? 'region' : x.surface, preset: st.preset,
        hasAudio: info.hasAudio, hasWebcam: !!cam, webcamOffset: x.camOffset,
        telemetry, telemetrySource: telemetry.length ? 'helper' : 'none', cursorCaptured: x.cursor,
        edits: defaultEdits({ duration: info.duration, crop: x.crop, telemetry, hasWebcam: !!cam, cursorCaptured: x.cursor }),
        thumb: await videoThumb(screen),
      };
      if (st.camShape) project.edits.webcam.shape = st.camShape;
      await db.putBlob(`${id}:screen`, screen);
      if (cam) await db.putBlob(`${id}:webcam`, cam);
      await db.putItem(project);
      go({ name: 'polish', id });
    } catch (e) {
      console.error(e);
      toast('error', `Could not save the recording: ${(e as Error).message}`);
      setPhase('setup');
    }
  }

  // Pop-out mini controls that stay on top of other apps (Document PiP)
  async function popOut(silent = false) {
    const dpip = (window as unknown as { documentPictureInPicture?: { requestWindow(o: object): Promise<Window> } }).documentPictureInPicture;
    if (!dpip) { if (!silent) toast('info', 'This browser can’t keep controls on top of other apps.'); return; }
    let w: Window;
    try { w = await dpip.requestWindow({ width: 340, height: 76 }); } catch { return; }
    [...document.styleSheets].forEach((ss) => {
      try {
        const style = w.document.createElement('style');
        style.textContent = [...ss.cssRules].map((rule) => rule.cssText).join('\n');
        w.document.head.appendChild(style);
      } catch {
        if (ss.href) { const l = w.document.createElement('link'); l.rel = 'stylesheet'; l.href = ss.href; w.document.head.appendChild(l); }
      }
    });
    w.document.body.style.margin = '0';
    w.addEventListener('pagehide', () => { r.current.pip = null; setPipWin(null); });
    r.current.pip = w;
    setPipWin(w);
  }

  const hud = (compact: boolean) => compact && phase !== 'recording' ? (
    <div className="flex h-[76px] items-center gap-3 bg-teal-900 px-4 text-white">
      <img src="/icon-192x192.png" alt="" className="h-9 w-9 rounded-lg" />
      <span className="text-sm font-semibold">{phase === 'countdown' ? <span className="font-mono text-3xl font-black text-gold">{count}</span> : phase === 'processing' ? 'Saving recording…' : 'Choose what to record…'}</span>
      {(phase === 'countdown' || phase === 'setup' || phase === 'region') && <button onClick={cancelSetup} className="ml-auto rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/20">Cancel</button>}
    </div>
  ) : (
    <div className={`flex items-center gap-3 ${compact ? 'h-[76px] bg-teal-900 px-3' : ''}`}>
      <span className={`flex items-center gap-2 font-mono font-bold text-white ${compact ? 'text-lg' : 'text-4xl'}`}>
        <span className={`rounded-full bg-rec ${paused ? '' : 'rec-dot'} ${compact ? 'h-3 w-3' : 'h-4 w-4'}`} />{fmtTime(elapsed)}
      </span>
      <div className="ml-auto flex items-center gap-2">
        <button onClick={togglePause} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-white/10 px-3 text-sm font-semibold text-white hover:bg-white/20">{paused ? <><Play size={16} />Resume</> : <><Pause size={16} />Pause</>}</button>
        <button onClick={() => stop()} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-rec px-4 text-sm font-bold text-white hover:bg-red-700"><Square size={14} fill="currentColor" />Stop</button>
      </div>
    </div>
  );

  // ---------------------------------------------------------------- views
  if (phase === 'recording' || phase === 'countdown' || phase === 'processing') {
    return (
      <div className="stage flex h-full flex-col items-center justify-center bg-teal-900 p-6 text-white">
        {phase === 'countdown' && (
          <div className="flex flex-col items-center gap-4">
            <span key={count} className="count-pop text-[9rem] font-black leading-none text-gold">{count}</span>
            <p className="text-teal-100">Switch to what you want to record…</p>
            <Button variant="dark" onClick={cancelSetup}>Cancel</Button>
          </div>
        )}
        {phase === 'processing' && (
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="animate-spin text-gold" size={40} />
            <p className="font-semibold">{progress}</p>
          </div>
        )}
        {phase === 'recording' && (
          <div className="w-full max-w-xl rounded-3xl bg-teal-850 p-6 shadow-2xl ring-1 ring-white/10">
            {hud(false)}
            {st.cam && camStream && (
              <div className="relative mt-5 flex justify-center">
                <CamPreview stream={camStream} shape={st.camShape} large />
              </div>
            )}
            <div className="mt-6 grid grid-cols-3 gap-3 text-sm">
              <div className="rounded-2xl bg-white/5 p-3">
                <p className="flex items-center gap-1.5 text-xs text-teal-200"><Mic size={13} />Microphone</p>
                <div className="mt-2"><Meter level={micLevel} muted={!st.mic || paused} /></div>
              </div>
              <div className="rounded-2xl bg-white/5 p-3">
                <p className="flex items-center gap-1.5 text-xs text-teal-200"><Volume2 size={13} />System audio</p>
                <div className="mt-2"><Meter level={sysLevel} muted={!st.sys || paused} /></div>
              </div>
              <div className="rounded-2xl bg-white/5 p-3">
                <p className="flex items-center gap-1.5 text-xs text-teal-200"><MousePointerClick size={13} />Clicks logged</p>
                <p className="mt-1 font-mono text-lg font-bold text-gold">{teleOn ? clicks : '—'}</p>
              </div>
            </div>
            <div className="mt-5 flex items-center gap-2">
              {!desktop && !pipWin && <Button variant="dark" size="sm" onClick={() => popOut()}><PictureInPicture2 size={14} />Pop-out controls</Button>}
              <Button variant="dark" size="sm" onClick={async () => { if (await askConfirm('Discard this recording?', { body: 'The recording so far will be thrown away.', ok: 'Discard', danger: true })) stop(true); }}><Trash2 size={14} />Discard</Button>
              <span className="ml-auto text-xs text-teal-200">{desktop ? 'Use the floating controls or your hotkeys to stop, pause or mark a zoom' : bstatus === 'connected' ? 'Helper: Ctrl+Alt+S stop · Ctrl+Alt+Z mark zoom' : 'Stop from here or the browser’s “Stop sharing” bar'}</span>
            </div>
          </div>
        )}
        {pipWin && createPortal(hud(true), pipWin.document.body)}
      </div>
    );
  }

  const sourceCard = (id: Source, icon: React.ReactNode, title: string, hint: string) => (
    <button
      onClick={() => set('source', id)}
      className={`flex flex-col items-start gap-2 rounded-2xl border-2 p-4 text-left transition-all ${st.source === id ? 'border-brand bg-teal-50' : 'border-teal-100 bg-white hover:border-teal-200'}`}
    >
      <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${st.source === id ? 'bg-brand text-gold' : 'bg-teal-50 text-brand'}`}>{icon}</span>
      <span className="font-semibold text-teal-900">{title}</span>
      <span className="text-xs text-teal-600">{hint}</span>
    </button>
  );

  return (
    <div className="scroll-thin h-full overflow-auto">
      <div className="mx-auto grid max-w-6xl gap-6 px-6 py-8 lg:grid-cols-[1fr_340px]">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-teal-900"><Video className="text-brand" />New recording</h1>
          <p className="mt-1 text-sm text-teal-600">Pick a source, set audio and webcam, then hit record. Polish and export come right after.</p>

          <h2 className="mt-6 text-xs font-bold uppercase tracking-wider text-teal-700">Source</h2>
          <div className="mt-2 grid grid-cols-3 gap-3">
            {sourceCard('monitor', <Monitor size={20} />, 'Entire screen', 'A whole display')}
            {sourceCard('window', <AppWindow size={20} />, 'Application window', 'One app, even when covered')}
            {sourceCard('region', <Crop size={20} />, 'Custom region', 'Drag a box on your screen')}
          </div>

          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-teal-700">Resolution</h2>
              <Segmented className="mt-2 w-full" value={st.preset} onChange={(v) => set('preset', v)} options={[
                { value: 'native', label: 'Native' }, { value: '1920x1080', label: '1920×1080' }, { value: '1280x720', label: '1280×720' },
              ]} />
              <p className="mt-1.5 text-xs text-teal-600">{st.source === 'region' && st.preset !== 'native' ? 'Region locks to 16:9 and exports at this size.' : 'Presets scale the capture to a fixed size.'}</p>
            </div>
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-teal-700">Frame rate</h2>
              <Segmented className="mt-2 w-full" value={st.fps} onChange={(v) => set('fps', v)} options={[{ value: 30, label: '30 fps' }, { value: 60, label: '60 fps' }]} />
            </div>
          </div>

          <h2 className="mt-6 text-xs font-bold uppercase tracking-wider text-teal-700">Audio</h2>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-teal-100 bg-white p-4">
              <div className="flex items-center gap-3">
                <button onClick={() => set('mic', !st.mic)} className={`flex h-10 w-10 items-center justify-center rounded-xl ${st.mic ? 'bg-brand text-gold' : 'bg-teal-50 text-teal-400'}`} aria-label="Toggle microphone">{st.mic ? <Mic size={18} /> : <MicOff size={18} />}</button>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-teal-900">Microphone</p>
                  <Meter level={micLevel} muted={!st.mic} />
                </div>
              </div>
              {st.mic && devices.mics.length > 0 && (
                <select value={st.micId} onChange={(e) => set('micId', e.target.value)} className="mt-3 w-full rounded-lg border border-teal-100 bg-white px-2 py-1.5 text-sm text-teal-900">
                  <option value="">Default microphone</option>
                  {devices.mics.filter((d) => d.deviceId && d.deviceId !== 'default').map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone'}</option>)}
                </select>
              )}
            </div>
            <div className="rounded-2xl border border-teal-100 bg-white p-4">
              <div className="flex items-center gap-3">
                <button onClick={() => set('sys', !st.sys)} className={`flex h-10 w-10 items-center justify-center rounded-xl ${st.sys ? 'bg-brand text-gold' : 'bg-teal-50 text-teal-400'}`} aria-label="Toggle system audio">{st.sys ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-teal-900">System audio</p>
                  <p className="text-xs text-teal-600">{st.sys ? 'Tick “Share audio” in the picker. Meter goes live once recording.' : 'Off'}</p>
                </div>
              </div>
            </div>
          </div>

          <h2 className="mt-6 text-xs font-bold uppercase tracking-wider text-teal-700">Webcam</h2>
          <div className="mt-2 flex flex-wrap items-center gap-4 rounded-2xl border border-teal-100 bg-white p-4">
            <Toggle checked={st.cam} onChange={(v) => set('cam', v)} label="Picture-in-picture webcam" hint="Recorded separately, so you can move and resize the bubble later." />
            {st.cam && (
              <>
                <Segmented value={st.camShape} onChange={(v) => set('camShape', v)} options={[{ value: 'circle', label: 'Circle' }, { value: 'squircle', label: 'Squircle' }, { value: 'rounded', label: 'Rounded' }]} />
                {devices.cams.length > 1 && (
                  <select value={st.camId} onChange={(e) => set('camId', e.target.value)} className="rounded-lg border border-teal-100 bg-white px-2 py-1.5 text-sm">
                    <option value="">Default camera</option>
                    {devices.cams.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Camera'}</option>)}
                  </select>
                )}
              </>
            )}
          </div>

        </div>

        {/* Side: preview + telemetry */}
        <aside className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button variant="danger" size="lg" onClick={() => start()} disabled={!support.display} className="w-full whitespace-nowrap">
              <span className="h-3 w-3 rounded-full bg-white" />Start recording
            </Button>
            <label className="flex items-center gap-2 text-sm text-teal-800">
              <input type="checkbox" checked={st.countdown} onChange={(e) => set('countdown', e.target.checked)} className="accent-[#004C52]" />
              <Timer size={15} /> 3-second countdown
            </label>
            {!desktop && captureSupport().docPip && (
              <label className="flex items-center gap-2 text-sm text-teal-800">
                <input type="checkbox" checked={st.popout} onChange={(e) => set('popout', e.target.checked)} className="accent-[#004C52]" />
                <PictureInPicture2 size={15} /> Floating controls on start
              </label>
            )}
          </div>
          <div className="overflow-hidden rounded-2xl border border-teal-100 bg-white">
            <div className="relative flex aspect-video items-center justify-center bg-gradient-to-br from-brand to-teal-900">
              <div className="absolute inset-5 rounded-lg bg-white/10 ring-1 ring-white/20" />
              <span className="relative text-xs font-semibold text-teal-100">{st.source === 'region' ? 'Region' : st.source === 'window' ? 'Window' : 'Screen'} · {st.preset === 'native' ? 'native size' : st.preset} · {st.fps} fps</span>
              {st.cam && camStream && <CamPreview stream={camStream} shape={st.camShape} />}
            </div>
          </div>

          <div className="rounded-2xl border border-teal-100 bg-white p-4">
            <div className="flex items-center gap-2">
              <Plug size={16} className={teleOn ? 'text-brand' : 'text-teal-400'} />
              <p className="text-sm font-semibold text-teal-900">Cursor & click telemetry</p>
              <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${teleOn ? 'bg-teal-100 text-brand' : 'bg-gold-100 text-teal-800'}`}>{desktop ? 'Built in' : bstatus === 'connected' ? 'Helper connected' : 'Helper not running'}</span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-teal-700">
              {teleOn
                ? `Clicks, cursor path and shortcut keys will be logged to drive auto-zoom, cursor polish and the keystroke overlay.${desktop ? ' (Not available for single-window recordings.)' : ''}`
                : 'Without the helper, Cast detects on-screen activity after recording to place zooms, and you can add zoom points by clicking the preview.'}
            </p>
            {!desktop && <button onClick={() => setHelpOpen(true)} className="mt-2 text-xs font-semibold text-brand hover:underline">How to run the desktop helper</button>}
          </div>

          {!support.display && (
            <div className="rounded-2xl border border-gold/50 bg-gold-100 p-4 text-sm text-teal-900">
              Screen capture isn't available on this page. {window.isSecureContext ? 'Try a current desktop browser, or install the Cast desktop app.' : 'Open Cast over https:// (see the banner above).'}
            </div>
          )}
        </aside>
      </div>

      {pipWin && createPortal(hud(true), pipWin.document.body)}
      {picker && <SourcePicker kinds={picker.kinds} onDone={(src) => { picker.resolve(src); setPicker(null); }} />}
      {phase === 'region' && regionFrame && (
        <RegionSelector
          image={regionFrame}
          instant={false}
          aspect={st.preset === 'native' ? null : 16 / 9}
          title="Select the region to record"
          onDone={(px) => r.current.regionResolve?.(px ? { x: px.x / regionFrame.width, y: px.y / regionFrame.height, w: px.w / regionFrame.width, h: px.h / regionFrame.height } : null)}
        />
      )}

      <Modal open={helpOpen} onClose={() => setHelpOpen(false)}>
        <div className="p-6">
          <h2 className="text-lg font-bold text-teal-900">Desktop telemetry helper</h2>
          <p className="mt-2 text-sm text-teal-700">Browsers can't see your pointer outside this tab. The small Cast helper runs on the computer you record and streams cursor, click and shortcut events to Cast — only while a recording is running.</p>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-teal-800">
            <li>Copy the <code className="rounded bg-teal-50 px-1">helper/</code> folder from the Cast server to the recording computer.</li>
            <li>Run <code className="rounded bg-teal-50 px-1">npm install</code> then <code className="rounded bg-teal-50 px-1">npm start</code> inside it (Node 18+).</li>
            <li>Keep this page open; the status here turns to “Helper connected”.</li>
          </ol>
          <label className="mt-4 block text-xs font-semibold text-teal-700">Helper address
            <input defaultValue={bridge.url} onBlur={(e) => bridge.setUrl(e.target.value)} className="mt-1 w-full rounded-lg border border-teal-100 px-2 py-1.5 font-mono text-sm" />
          </label>
          <div className="mt-5 flex justify-end"><Button onClick={() => setHelpOpen(false)}>Got it</Button></div>
        </div>
      </Modal>
    </div>
  );
}

function CamPreview({ stream, shape, large }: { stream: MediaStream; shape: CamShape; large?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (ref.current) { ref.current.srcObject = stream; ref.current.play().catch(() => {}); } }, [stream]);
  const radius = shape === 'circle' ? '9999px' : shape === 'squircle' ? '38%' : '18%';
  return (
    <video ref={ref} muted playsInline className={`object-cover ring-[3px] ring-gold ${large ? 'h-40 w-40' : 'absolute bottom-3 right-3 h-20 w-20'}`} style={{ borderRadius: radius, transform: 'scaleX(-1)' }} title={large ? 'Only you see this preview' : undefined} />
  );
}

