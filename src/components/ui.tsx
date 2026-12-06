import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';

type Variant = 'primary' | 'gold' | 'ghost' | 'outline' | 'danger' | 'dark';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand text-white hover:bg-teal-800 shadow-sm',
  gold: 'bg-gold text-teal-900 hover:bg-gold-600 shadow-sm',
  ghost: 'text-teal-800 hover:bg-teal-100',
  outline: 'border border-teal-200 bg-white text-teal-900 hover:border-brand hover:bg-teal-50',
  danger: 'bg-rec text-white hover:bg-red-700 shadow-sm',
  dark: 'bg-white/10 text-white hover:bg-white/20',
};

export function Button({ variant = 'primary', size = 'md', className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; ref?: React.Ref<HTMLButtonElement> }) {
  const sz = size === 'sm' ? 'h-8 px-3 text-xs gap-1.5' : size === 'lg' ? 'h-12 px-5 text-base gap-2.5' : 'h-10 px-4 text-sm gap-2';
  return (
    <button
      {...p}
      className={`inline-flex items-center justify-center rounded-xl font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${sz} ${VARIANTS[variant]} ${className}`}
    />
  );
}

export function IconButton({ active, dark, className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; dark?: boolean }) {
  const base = dark
    ? active ? 'bg-gold text-teal-900' : 'text-teal-100 hover:bg-white/10'
    : active ? 'bg-brand text-white' : 'text-teal-800 hover:bg-teal-100';
  return <button {...p} className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${base} ${className}`} />;
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`flex items-start justify-between gap-3 py-1.5 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-teal-900">{label}</span>
        {hint && <span className="block text-xs text-teal-600">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? 'bg-brand' : 'bg-teal-200'}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </button>
    </label>
  );
}

export function Slider({ label, value, min, max, step = 0.01, onChange, format }: { label: ReactNode; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return (
    <label className="block py-1.5">
      <span className="mb-1.5 flex items-center justify-between text-sm">
        <span className="font-medium text-teal-900">{label}</span>
        <span className="font-mono text-xs text-teal-600">{format ? format(value) : value}</span>
      </span>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, className = '' }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={`inline-flex rounded-xl bg-teal-100 p-1 ${className}`}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${value === o.value ? 'bg-white text-brand shadow-sm' : 'text-teal-700 hover:text-brand'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, icon, children, right }: { title: string; icon?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-b border-teal-100 px-4 py-3.5">
      <header className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-teal-700">{icon}{title}</h3>
        {right}
      </header>
      {children}
    </section>
  );
}

export function Meter({ level, muted }: { level: number; muted?: boolean }) {
  const bars = 14;
  return (
    <div className="flex h-3 items-end gap-[2px]" aria-label="level">
      {Array.from({ length: bars }, (_, i) => {
        const on = !muted && level * bars > i;
        const color = i > bars * 0.82 ? 'bg-rec' : i > bars * 0.6 ? 'bg-gold' : 'bg-brand';
        return <span key={i} className={`w-1.5 rounded-sm transition-opacity ${color} ${on ? 'opacity-100' : 'opacity-15'}`} style={{ height: `${40 + (i / bars) * 60}%` }} />;
      })}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-md border border-teal-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-700 shadow-[0_1px_0_#B9D6D4]">{children}</kbd>;
}

// ---------------------------------------------------------------- toasts
type ToastKind = 'success' | 'info' | 'error';
interface Toast { id: number; kind: ToastKind; text: ReactNode; action?: { label: string; run: () => void } }
const ToastCtx = createContext<(kind: ToastKind, text: ReactNode, action?: Toast['action']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((kind: ToastKind, text: ReactNode, action?: Toast['action']) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-3), { id, kind, text, action }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), kind === 'error' ? 9000 : 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2">
        {items.map((t) => (
          <div key={t.id} className="toast-in pointer-events-auto flex max-w-lg items-center gap-3 rounded-xl bg-teal-900 px-4 py-2.5 text-sm text-white shadow-xl ring-1 ring-white/10">
            {t.kind === 'success' ? <CheckCircle2 size={18} className="shrink-0 text-gold" /> : t.kind === 'error' ? <TriangleAlert size={18} className="shrink-0 text-rec" /> : <Info size={18} className="shrink-0 text-teal-200" />}
            <span className="min-w-0">{t.text}</span>
            {t.action && <button className="shrink-0 font-semibold text-gold hover:underline" onClick={t.action.run}>{t.action.label}</button>}
            <button className="shrink-0 text-teal-200 hover:text-white" onClick={() => setItems((s) => s.filter((x) => x.id !== t.id))} aria-label="Dismiss"><X size={14} /></button>
          </div>
        ))}
      </div>
      <DialogHost />
    </ToastCtx.Provider>
  );
}

export function Modal({ open, onClose, children, wide }: { open: boolean; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-teal-950/60 p-4 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`splash-in max-h-[92vh] w-full overflow-auto rounded-2xl bg-white shadow-2xl ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>{children}</div>
    </div>
  );
}

// ------------------------------------------------------------------ in-app dialogs
// window.prompt() doesn't exist in the desktop app (it returns null), so every
// question goes through these instead — same look in the browser and on the desktop.
type Ask =
  | { kind: 'text'; title: string; label?: string; value: string; ok: string; resolve: (v: string | null) => void }
  | { kind: 'confirm'; title: string; body?: ReactNode; ok: string; danger?: boolean; resolve: (v: boolean) => void };
let pushAsk: ((a: Ask) => void) | null = null;

export function askText(title: string, opts: { label?: string; value?: string; ok?: string } = {}) {
  return new Promise<string | null>((resolve) => {
    if (!pushAsk) return resolve(null);
    pushAsk({ kind: 'text', title, label: opts.label, value: opts.value ?? '', ok: opts.ok ?? 'OK', resolve });
  });
}
export function askConfirm(title: string, opts: { body?: ReactNode; ok?: string; danger?: boolean } = {}) {
  return new Promise<boolean>((resolve) => {
    if (!pushAsk) return resolve(false);
    pushAsk({ kind: 'confirm', title, body: opts.body, ok: opts.ok ?? 'OK', danger: opts.danger, resolve });
  });
}

function DialogHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const okBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    pushAsk = (a) => { setText(a.kind === 'text' ? a.value : ''); setAsk(a); };
    return () => { pushAsk = null; };
  }, []);
  useEffect(() => {
    if (!ask) return;
    const t = setTimeout(() => (ask.kind === 'text' ? input.current?.select() : okBtn.current?.focus()), 30);
    return () => clearTimeout(t);
  }, [ask]);
  if (!ask) return null;
  const close = (ok: boolean) => {
    if (ask.kind === 'text') ask.resolve(ok && text.trim() ? text.trim() : null);
    else ask.resolve(ok);
    setAsk(null);
  };
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-teal-950/60 p-4 backdrop-blur-sm"
      onMouseDown={(e) => { if (e.target === e.currentTarget) close(false); }}
      onKeyDown={(e) => { if (e.key === 'Escape') close(false); }}>
      <form role="dialog" aria-modal="true" aria-label={ask.title} className="splash-in w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
        onSubmit={(e) => { e.preventDefault(); close(true); }}>
        <h2 className="text-base font-bold text-teal-950">{ask.title}</h2>
        {ask.kind === 'confirm' && ask.body && <div className="mt-2 text-sm text-teal-700">{ask.body}</div>}
        {ask.kind === 'text' && (
          <label className="mt-3 block">
            {ask.label && <span className="mb-1 block text-xs font-semibold text-teal-700">{ask.label}</span>}
            <input ref={input} value={text} onChange={(e) => setText(e.target.value)} maxLength={80}
              className="h-10 w-full rounded-lg border border-teal-200 px-3 text-sm text-teal-950 outline-none focus:border-brand focus:ring-2 focus:ring-gold/40" />
          </label>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => close(false)}>Cancel</Button>
          <Button ref={okBtn} type="submit" variant={ask.kind === 'confirm' && ask.danger ? 'danger' : 'primary'}
            disabled={ask.kind === 'text' && !text.trim()}>{ask.ok}</Button>
        </div>
      </form>
    </div>
  );
}
