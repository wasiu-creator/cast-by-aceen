// Small views rendered in the desktop app's helper windows: region overlay, pins, webcam bubble, countdown.
import { useEffect, useRef, useState } from 'react';
import { Copy, X } from 'lucide-react';
import { desktop } from '../lib/desktop';
import { RegionSelector } from './RegionSelector';

/** Full-screen frozen desktop with a region selector; one window per display. */
export function Overlay() {
  const [img, setImg] = useState<{ canvas: HTMLCanvasElement; mode: 'shot' | 'record'; aspect: number | null } | null>(null);
  useEffect(() => {
    document.body.style.background = '#000';
    desktop?.overlayInit().then(async (o) => {
      const el = new Image();
      el.src = o.image;
      await el.decode();
      const c = document.createElement('canvas');
      c.width = el.naturalWidth; c.height = el.naturalHeight;
      c.getContext('2d')!.drawImage(el, 0, 0);
      setImg({ canvas: c, mode: o.mode, aspect: o.aspect });
    });
  }, []);
  if (!img) return null;
  const { canvas } = img;
  return (
    <RegionSelector
      image={canvas}
      instant={img.mode === 'shot'}
      aspect={img.aspect}
      title={img.mode === 'record' ? 'Drag the area to record, then press Enter' : undefined}
      onDone={(r) => desktop?.overlayDone(r && r.w > 2 && r.h > 2 ? { x: r.x / canvas.width, y: r.y / canvas.height, w: r.w / canvas.width, h: r.h / canvas.height } : null)}
    />
  );
}

/** Always-on-top pinned screenshot. Drag to move, resize from the edges, double-click or Esc to close. */
export function PinView() {
  const [pin, setPin] = useState<{ url: string; name: string } | null>(null);
  const [opacity, setOpacity] = useState(1);
  useEffect(() => {
    document.title = 'Pinned';
    desktop?.pinInit().then((p) => { setPin(p); document.title = `📌 ${p.name}`; });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') window.close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!pin) return null;
  return (
    <div className="app-drag group relative h-screen w-screen overflow-hidden bg-teal-950" onDoubleClick={() => window.close()}
      onWheel={(e) => setOpacity((o) => Math.min(1, Math.max(0.2, o - e.deltaY * 0.001)))} title="Scroll to fade · double-click or Esc to close">
      <img src={pin.url} alt={pin.name} draggable={false} className="h-full w-full object-contain" style={{ opacity }} />
      <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
        <button onClick={async () => { const b = await (await fetch(pin.url)).blob(); await desktop?.copyImage(await b.arrayBuffer()); }} className="no-drag rounded-lg bg-teal-900/85 p-1.5 text-white hover:bg-brand" title="Copy"><Copy size={14} /></button>
        <button onClick={() => window.close()} className="no-drag rounded-lg bg-teal-900/85 p-1.5 text-white hover:bg-rec" title="Close"><X size={14} /></button>
      </div>
      <span className="pointer-events-none absolute inset-0 rounded-sm ring-2 ring-inset ring-gold/70" />
    </div>
  );
}

/** Transparent page background for the small floating windows. */
function useTransparent() {
  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
  }, []);
}

/**
 * The presenter's webcam while Cast's window is hidden for recording. Drag it anywhere.
 * It's kept out of the capture: the webcam is recorded on its own and placed in the editor.
 */
export function CamBubble({ shape, camId }: { shape: string; camId: string }) {
  useTransparent();
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    document.title = 'Cast webcam';
    let stream: MediaStream | null = null;
    let alive = true;
    navigator.mediaDevices.getUserMedia({ video: camId && camId !== 'default' ? { deviceId: { exact: camId } } : true })
      .then((s) => { if (!alive) { s.getTracks().forEach((t) => t.stop()); return; } stream = s; if (ref.current) { ref.current.srcObject = s; ref.current.play().catch(() => {}); } })
      .catch(() => setFailed(true));
    return () => { alive = false; stream?.getTracks().forEach((t) => t.stop()); };
  }, [camId]);
  const radius = shape === 'circle' ? '9999px' : shape === 'squircle' ? '38%' : '18%';
  return (
    <div className="flex h-screen w-screen items-center justify-center p-2 select-none" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties} title="Only you see this bubble. Drag to move.">
      {failed
        ? <span className="rounded-xl bg-teal-900/85 px-3 py-2 text-center text-xs font-semibold text-white">Webcam is recording</span>
        : <video ref={ref} muted playsInline className="h-full w-full object-cover shadow-2xl ring-[3px] ring-gold" style={{ borderRadius: radius, transform: 'scaleX(-1)' }} />}
    </div>
  );
}

/** Countdown before a timed screenshot, in the middle of the screen. */
export function CountdownView({ seconds }: { seconds: number }) {
  useTransparent();
  const [n, setN] = useState(seconds);
  useEffect(() => {
    document.title = 'Cast countdown';
    const t0 = performance.now();
    const t = setInterval(() => setN(Math.max(1, seconds - Math.floor((performance.now() - t0) / 1000))), 100);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') desktop?.cancelCountdown(); };
    window.addEventListener('keydown', onKey);
    return () => { clearInterval(t); window.removeEventListener('keydown', onKey); };
  }, [seconds]);
  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 select-none">
      <div className="flex h-[240px] w-[240px] flex-col items-center justify-center rounded-full bg-teal-900/90 shadow-2xl ring-4 ring-gold/70">
        <span key={n} className="count-pop text-[7.5rem] font-black leading-none text-gold">{n}</span>
        <span className="mt-1 text-xs font-semibold text-teal-100">Screenshot in…</span>
      </div>
      <button onClick={() => desktop?.cancelCountdown()} className="rounded-xl bg-teal-900/90 px-4 py-1.5 text-sm font-semibold text-white hover:bg-teal-800">Cancel</button>
    </div>
  );
}
