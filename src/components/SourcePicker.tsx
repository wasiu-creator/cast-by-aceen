import { useEffect, useState } from 'react';
import { AppWindow, Loader2, Monitor, RefreshCw, X } from 'lucide-react';
import { desktop, type DesktopSource } from '../lib/desktop';
import { Modal } from './ui';

/** Desktop app: pick a screen or window to capture, with live thumbnails. */
export function SourcePicker({ kinds, onDone }: { kinds: ('screen' | 'window')[]; onDone: (s: DesktopSource | null) => void }) {
  const [sources, setSources] = useState<DesktopSource[] | null>(null);
  const load = () => { setSources(null); desktop?.getSources(kinds).then(setSources); };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  const title = kinds.includes('window') && !kinds.includes('screen') ? 'Choose a window' : 'Choose a screen';
  return (
    <Modal open onClose={() => onDone(null)} wide>
      <div className="flex items-center justify-between border-b border-teal-100 px-6 py-4">
        <h2 className="flex items-center gap-2 text-lg font-bold text-teal-900">{kinds.includes('window') ? <AppWindow size={20} className="text-brand" /> : <Monitor size={20} className="text-brand" />}{title}</h2>
        <div className="flex items-center gap-1">
          <button onClick={load} className="rounded-lg p-1.5 text-teal-600 hover:bg-teal-50" aria-label="Refresh"><RefreshCw size={16} /></button>
          <button onClick={() => onDone(null)} className="rounded-lg p-1.5 text-teal-600 hover:bg-teal-50" aria-label="Close"><X size={18} /></button>
        </div>
      </div>
      <div className="scroll-thin max-h-[65vh] overflow-auto p-5">
        {!sources ? (
          <div className="flex items-center justify-center gap-2 py-16 text-teal-600"><Loader2 className="animate-spin" size={18} />Looking for {kinds.includes('window') ? 'windows' : 'screens'}…</div>
        ) : sources.length === 0 ? (
          <p className="py-16 text-center text-sm text-teal-600">Nothing to capture was found.</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            {sources.map((s) => (
              <button key={s.id} onClick={() => onDone(s)} className="group flex flex-col overflow-hidden rounded-xl border-2 border-teal-100 bg-white text-left transition-all hover:border-brand hover:shadow-md focus:border-gold focus:outline-none">
                <span className="checker flex aspect-video items-center justify-center overflow-hidden bg-teal-900">
                  <img src={s.thumbnail} alt="" className="max-h-full max-w-full object-contain" />
                </span>
                <span className="flex items-center gap-2 px-3 py-2">
                  {s.appIcon ? <img src={s.appIcon} alt="" className="h-4 w-4" /> : s.kind === 'screen' ? <Monitor size={14} className="text-brand" /> : <AppWindow size={14} className="text-brand" />}
                  <span className="truncate text-sm font-semibold text-teal-900">{s.name}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
