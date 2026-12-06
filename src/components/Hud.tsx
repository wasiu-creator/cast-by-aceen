import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Square, Trash2, ZoomIn } from 'lucide-react';
import { hudChannel, type HudCommand, type HudState } from '../lib/hud';
import { fmtTime } from '../lib/util';

/** Desktop app: the floating, always-on-top recording controls (its own window, hidden from capture). */
export function Hud() {
  const [s, setS] = useState<HudState | null>(null);
  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    const ch = hudChannel();
    ch.onmessage = (e) => { if (e.data?.phase) setS(e.data as HudState); };
    return () => ch.close();
  }, []);
  // The HUD is a 60 px strip, too small for a dialog: Discard asks by turning red for 3 s.
  const [armed, setArmed] = useState(false);
  const disarm = useRef<ReturnType<typeof setTimeout> | null>(null);
  const discard = () => {
    if (armed) { setArmed(false); send('cancel'); return; }
    setArmed(true);
    if (disarm.current) clearTimeout(disarm.current);
    disarm.current = setTimeout(() => setArmed(false), 3000);
  };
  const send = (cmd: HudCommand) => { const ch = hudChannel(); ch.postMessage({ cmd }); ch.close(); };
  const btn = 'no-drag inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-2.5 text-sm font-semibold transition-colors';
  return (
    <div className="app-drag flex h-screen items-center gap-2 rounded-2xl bg-teal-900/95 px-3 text-white shadow-2xl ring-1 ring-white/10 select-none">
      <img src="/icon-192x192.png" alt="" className="h-8 w-8 rounded-lg" draggable={false} />
      {s?.phase === 'countdown' ? (
        <span className="flex-1 text-center font-mono text-3xl font-black text-gold">{s.count}</span>
      ) : (
        <>
          <span className="flex min-w-[78px] items-center gap-2 font-mono text-lg font-bold">
            <span className={`h-3 w-3 rounded-full bg-rec ${s?.phase === 'paused' ? 'opacity-50' : 'rec-dot'}`} />{fmtTime(s?.elapsed ?? 0)}
          </span>
          {s && s.mic >= 0 && (
            <span className="h-6 w-1.5 overflow-hidden rounded-full bg-white/15" title="Microphone level">
              <span className="block w-full rounded-full bg-gold transition-all" style={{ height: `${Math.round(s.mic * 100)}%`, marginTop: `${100 - Math.round(s.mic * 100)}%` }} />
            </span>
          )}
          <span className="ml-auto flex items-center gap-1">
            <button onClick={() => send('mark')} className={`${btn} bg-white/10 hover:bg-white/20`} title="Mark a zoom point"><ZoomIn size={16} /></button>
            <button onClick={() => send('pause')} className={`${btn} bg-white/10 hover:bg-white/20`} title={s?.phase === 'paused' ? 'Resume' : 'Pause'}>{s?.phase === 'paused' ? <Play size={16} /> : <Pause size={16} />}</button>
            <button onClick={discard} className={`${btn} ${armed ? 'bg-rec px-3 hover:bg-red-700' : 'bg-white/10 hover:bg-white/20'}`} title={armed ? 'Click again to discard' : 'Discard'}><Trash2 size={16} />{armed && 'Discard?'}</button>
            <button onClick={() => send('stop')} className={`${btn} bg-rec px-3 font-bold hover:bg-red-700`}><Square size={13} fill="currentColor" />Stop</button>
          </span>
        </>
      )}
      {s?.phase === 'countdown' && <button onClick={() => send('cancel')} className={`${btn} bg-white/10 hover:bg-white/20`}>Cancel</button>}
    </div>
  );
}
