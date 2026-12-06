import { useEffect, useRef, useState } from 'react';
import { Check, Maximize, X } from 'lucide-react';
import { BRAND } from '../lib/brand';

export interface PixelRect { x: number; y: number; w: number; h: number }

interface Props {
  image: HTMLCanvasElement;
  /** Lock the selection to an aspect ratio (w/h). */
  aspect?: number | null;
  /** Confirm automatically on mouse-up (quick-capture style). */
  instant?: boolean;
  title?: string;
  onDone: (r: PixelRect | null) => void;
  extra?: React.ReactNode;
}

export function RegionSelector({ image, aspect = null, instant = true, title, onDone, extra }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [mouse, setMouse] = useState<{ x: number; y: number } | null>(null);
  const [sel, setSel] = useState<PixelRect | null>(null);
  const drag = useRef<{ mode: 'new' | 'move'; ox: number; oy: number; start: PixelRect | null } | null>(null);

  // Fit the frozen frame to the viewport
  const s = Math.min(view.w / image.width, view.h / image.height);
  const dw = image.width * s, dh = image.height * s;
  const ox = (view.w - dw) / 2, oy = (view.h - dh) / 2;
  const toImg = (cx: number, cy: number) => ({
    x: Math.max(0, Math.min(image.width, Math.round((cx - ox) / s))),
    y: Math.max(0, Math.min(image.height, Math.round((cy - oy) / s))),
  });

  useEffect(() => {
    const on = () => setView({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    document.documentElement.requestFullscreen?.().catch(() => {});
    return () => {
      window.removeEventListener('resize', on);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onDone(null); }
      if (e.key === 'Enter') { e.preventDefault(); onDone(sel && sel.w > 2 && sel.h > 2 ? sel : { x: 0, y: 0, w: image.width, h: image.height }); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [sel, image, onDone]);

  // Draw overlay
  useEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = view.w * dpr; c.height = view.h * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#001F22';
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.drawImage(image, ox, oy, dw, dh);
    ctx.fillStyle = 'rgba(0, 31, 34, 0.55)';
    if (sel && sel.w > 0 && sel.h > 0) {
      const rx = ox + sel.x * s, ry = oy + sel.y * s, rw = sel.w * s, rh = sel.h * s;
      ctx.beginPath();
      ctx.rect(0, 0, view.w, view.h);
      ctx.rect(rx, ry, rw, rh);
      ctx.fill('evenodd');
      ctx.strokeStyle = BRAND.gold; ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.strokeRect(rx, ry, rw, rh);
      // corner ticks
      ctx.fillStyle = BRAND.gold;
      for (const [x, y] of [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]]) ctx.fillRect(x - 4, y - 4, 8, 8);
      // size label
      const label = `${sel.w} × ${sel.h}`;
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 16;
      const ly = ry > 30 ? ry - 28 : ry + rh + 6;
      ctx.fillStyle = BRAND.teal;
      ctx.beginPath(); ctx.roundRect(rx, ly, tw, 22, 6); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(label, rx + 8, ly + 15);
    } else {
      ctx.fillRect(0, 0, view.w, view.h);
    }
    // crosshair
    if (mouse && !drag.current) {
      ctx.strokeStyle = 'rgba(253,185,2,0.85)'; ctx.lineWidth = 1; ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(0, mouse.y + 0.5); ctx.lineTo(view.w, mouse.y + 0.5); ctx.moveTo(mouse.x + 0.5, 0); ctx.lineTo(mouse.x + 0.5, view.h); ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [image, sel, mouse, view, s, ox, oy, dw, dh]);

  // Loupe (magnifier with pixel position and colour)
  const [hex, setHex] = useState('#000000');
  useEffect(() => {
    if (!mouse || !loupeRef.current) return;
    const p = toImg(mouse.x, mouse.y);
    const l = loupeRef.current.getContext('2d')!;
    l.imageSmoothingEnabled = false;
    l.fillStyle = '#000'; l.fillRect(0, 0, 132, 132);
    l.drawImage(image, p.x - 5, p.y - 5, 11, 11, 0, 0, 132, 132);
    l.strokeStyle = BRAND.gold; l.lineWidth = 2; l.strokeRect(60, 60, 12, 12);
    const px = image.getContext('2d')!.getImageData(Math.min(image.width - 1, p.x), Math.min(image.height - 1, p.y), 1, 1).data;
    setHex('#' + [px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mouse, image]);

  const constrain = (a: { x: number; y: number }, b: { x: number; y: number }): PixelRect => {
    let w = b.x - a.x, h = b.y - a.y;
    if (aspect) {
      const sw = Math.sign(w) || 1, sh = Math.sign(h) || 1;
      const aw = Math.abs(w), ah = Math.abs(h);
      if (aw / Math.max(1, ah) > aspect) h = sh * (aw / aspect); else w = sw * (ah * aspect);
    }
    let x = w < 0 ? a.x + w : a.x, y = h < 0 ? a.y + h : a.y;
    w = Math.abs(w); h = Math.abs(h);
    x = Math.max(0, x); y = Math.max(0, y);
    w = Math.min(w, image.width - x); h = Math.min(h, image.height - y);
    if (aspect) { if (w / Math.max(1, h) > aspect) w = h * aspect; else h = w / aspect; }
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  };

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toImg(e.clientX, e.clientY);
    if (!instant && sel && p.x > sel.x && p.x < sel.x + sel.w && p.y > sel.y && p.y < sel.y + sel.h) {
      drag.current = { mode: 'move', ox: p.x, oy: p.y, start: sel };
    } else {
      drag.current = { mode: 'new', ox: p.x, oy: p.y, start: null };
      setSel({ x: p.x, y: p.y, w: 0, h: 0 });
    }
  };
  const onMove = (e: React.PointerEvent) => {
    setMouse({ x: e.clientX, y: e.clientY });
    const d = drag.current;
    if (!d) return;
    const p = toImg(e.clientX, e.clientY);
    if (d.mode === 'new') setSel(constrain({ x: d.ox, y: d.oy }, p));
    else if (d.start) {
      const nx = Math.max(0, Math.min(image.width - d.start.w, d.start.x + p.x - d.ox));
      const ny = Math.max(0, Math.min(image.height - d.start.h, d.start.y + p.y - d.oy));
      setSel({ ...d.start, x: nx, y: ny });
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (instant && d?.mode === 'new') {
      if (sel && sel.w > 4 && sel.h > 4) onDone(sel);
      else setSel(null);
    }
  };

  const mp = mouse ? toImg(mouse.x, mouse.y) : null;
  const loupeLeft = mouse ? (mouse.x + 160 > view.w ? mouse.x - 156 : mouse.x + 20) : 0;
  const loupeTop = mouse ? (mouse.y + 190 > view.h ? mouse.y - 186 : mouse.y + 20) : 0;
  const full = () => {
    if (aspect) {
      let w = image.width, h = Math.round(w / aspect);
      if (h > image.height) { h = image.height; w = Math.round(h * aspect); }
      onDone({ x: Math.round((image.width - w) / 2), y: Math.round((image.height - h) / 2), w, h });
    } else onDone({ x: 0, y: 0, w: image.width, h: image.height });
  };

  return (
    <div className="fixed inset-0 z-[150] select-none" style={{ cursor: 'crosshair' }}>
      <canvas ref={ref} className="absolute inset-0 h-full w-full" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setMouse(null)} />
      {mouse && mp && (
        <div className="pointer-events-none absolute overflow-hidden rounded-xl border-2 border-gold bg-teal-950 shadow-2xl" style={{ left: loupeLeft, top: loupeTop, width: 136 }}>
          <canvas ref={loupeRef} width={132} height={132} className="block" style={{ imageRendering: 'pixelated' }} />
          <div className="flex items-center justify-between px-2 py-1 font-mono text-[10px] text-teal-100">
            <span>{mp.x}, {mp.y}</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm ring-1 ring-white/30" style={{ background: hex }} />{hex}</span>
          </div>
        </div>
      )}
      <div className="absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-2 rounded-2xl bg-teal-900/90 px-3 py-2 text-sm text-white shadow-xl ring-1 ring-white/10 backdrop-blur" onPointerDown={(e) => e.stopPropagation()}>
        <img src="/favicon-64x64.png" alt="" className="h-6 w-6 rounded-md" />
        <span className="font-semibold">{title ?? 'Drag to select a region'}</span>
        <span className="text-teal-200">· Enter to confirm · Esc to cancel</span>
        {extra}
        <button onClick={full} className="ml-2 inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold hover:bg-white/20"><Maximize size={13} />{aspect ? 'Largest' : 'Whole screen'}</button>
        {!instant && sel && sel.w > 4 && (
          <button onClick={() => onDone(sel)} className="inline-flex items-center gap-1 rounded-lg bg-gold px-2.5 py-1 text-xs font-bold text-teal-900"><Check size={13} />Use region</button>
        )}
        <button onClick={() => onDone(null)} className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-xs hover:bg-white/20" aria-label="Cancel"><X size={13} /></button>
      </div>
    </div>
  );
}
