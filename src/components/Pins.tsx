import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { pinStore, usePins, type Pin } from '../lib/pins';

/** In-app floating pins (fallback when Document Picture-in-Picture is unavailable). */
export function Pins() {
  const pins = usePins();
  return <>{pins.map((p, i) => <FloatingPin key={p.id} pin={p} index={i} />)}</>;
}

function FloatingPin({ pin, index }: { pin: Pin; index: number }) {
  const s = Math.min(1, 360 / Math.max(pin.w, pin.h));
  const [pos, setPos] = useState({ x: window.innerWidth - pin.w * s - 32 - index * 24, y: 80 + index * 24 });
  const [opacity, setOpacity] = useState(1);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  return (
    <div
      className="fixed z-[120] overflow-hidden rounded-xl bg-teal-900 shadow-2xl ring-2 ring-gold"
      style={{ left: pos.x, top: pos.y, width: pin.w * s, opacity, resize: 'both', minWidth: 120, minHeight: 80 }}
    >
      <div
        className="flex cursor-move items-center gap-2 bg-teal-900 px-2 py-1 text-xs text-teal-100"
        onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}
        onPointerMove={(e) => { if (drag.current) setPos({ x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy }); }}
        onPointerUp={() => { drag.current = null; }}
      >
        <span className="truncate font-semibold">📌 {pin.name}</span>
        <input type="range" min={0.3} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} onPointerDown={(e) => e.stopPropagation()} className="ml-auto w-16" title="Opacity" />
        <button onClick={() => { pinStore.remove(pin.id); URL.revokeObjectURL(pin.url); }} onPointerDown={(e) => e.stopPropagation()} aria-label="Close pin" className="hover:text-white"><X size={14} /></button>
      </div>
      <img src={pin.url} alt={pin.name} className="block h-[calc(100%-26px)] w-full object-contain" draggable={false} />
    </div>
  );
}
