import { useEffect, useRef, useState } from 'react';
import { Download, Monitor } from 'lucide-react';
import { desktop } from '../lib/desktop';
import { fmtBytes } from '../lib/util';

export type DownloadItem = { file: string; platform: string; url: string; size: number };

const LABEL: Record<string, string> = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };

export function visitorPlatform() {
  const ua = navigator.userAgent;
  return /Windows/.test(ua) ? 'windows' : /Mac OS X|Macintosh/.test(ua) ? 'mac' : 'linux';
}

let cache: Promise<DownloadItem[]> | null = null;
function loadDownloads() {
  cache ??= fetch('/api/downloads', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : { downloads: [] }))
    .then((j) => (Array.isArray(j.downloads) ? j.downloads : []))
    .catch(() => { cache = null; return []; });
  return cache;
}

const CHUNK = 8 * 1024 * 1024;

/**
 * Fetch an installer in 8 MB ranges from inside the page, retrying each piece.
 * The page's own connection already trusts this server's certificate, and a dropped
 * piece is simply fetched again — so a flaky network or a self-signed certificate
 * doesn't kill a 100+ MB download the way a plain link can.
 */
export async function fetchInstaller(d: DownloadItem, onProgress: (done: number) => void, signal: AbortSignal) {
  const parts: Blob[] = [];
  let done = 0;
  while (done < d.size) {
    const end = Math.min(done + CHUNK, d.size) - 1;
    let part: Blob | null = null;
    for (let attempt = 0; !part; attempt++) {
      try {
        const r = await fetch(d.url, { headers: { range: `bytes=${done}-${end}` }, cache: 'no-store', signal });
        if (r.status === 200 && done === 0 && Number(r.headers.get('content-length')) === d.size) {
          // server without range support: stream the whole file once
          const whole = await r.blob(); onProgress(d.size); return whole;
        }
        if (r.status !== 206) throw new Error(`HTTP ${r.status}`);
        const b = await r.blob();
        if (b.size !== end - done + 1) throw new Error('short read');
        part = b;
      } catch (e) {
        if (signal.aborted) throw e;
        if (attempt >= 5) throw e;
        await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
      }
    }
    parts.push(part);
    done = end + 1;
    onProgress(done);
  }
  return new Blob(parts, { type: 'application/octet-stream' });
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Installers hosted by this server; empty inside the desktop app itself. */
export function useDownloads() {
  const [list, setList] = useState<DownloadItem[]>([]);
  useEffect(() => { if (!desktop) loadDownloads().then(setList); }, []);
  return list;
}

/**
 * "Get the desktop app" — shown whenever the server hosts any installer.
 * The visitor's own OS is listed first; every other build is still offered.
 */
export function GetDesktopApp({ variant }: { variant: 'header' | 'hero' }) {
  const list = useDownloads();
  const [open, setOpen] = useState(false);
  const [job, setJob] = useState<{ d: DownloadItem; done: number; error?: string; saved?: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const start = async (d: DownloadItem) => {
    abort.current?.abort();
    const ac = new AbortController(); abort.current = ac;
    setJob({ d, done: 0 });
    try {
      const blob = await fetchInstaller(d, (done) => setJob({ d, done }), ac.signal);
      saveBlob(blob, d.file);
      setJob({ d, done: d.size, saved: true });
    } catch (e) {
      if (!ac.signal.aborted) setJob({ d, done: 0, error: (e as Error).message || 'Network error' });
    }
  };
  const busy = !!job && !job.saved && !job.error;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (!list.length) return null;

  const mine = visitorPlatform();
  const sorted = [...list].sort((a, b) => Number(b.platform === mine) - Number(a.platform === mine));
  const cls = variant === 'hero'
    ? 'inline-flex h-12 items-center gap-2 rounded-xl bg-white/10 px-4 text-sm font-semibold text-white ring-1 ring-white/20 hover:bg-white/20'
    : 'inline-flex h-9 items-center gap-2 rounded-lg bg-gold px-3 text-sm font-semibold text-teal-950 hover:brightness-105';

  return (
    <div ref={ref} className="relative">
      <button className={cls} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Download size={variant === 'hero' ? 18 : 16} />{busy && job ? `Downloading… ${Math.floor((job.done / job.d.size) * 100)}%` : 'Get the desktop app'}
      </button>
      {open && (
        <div role="menu" className={`absolute z-50 mt-2 w-80 rounded-xl border border-teal-100 bg-white p-1.5 text-teal-900 shadow-xl ${variant === 'header' ? 'right-0' : 'left-0'}`}>
          {sorted.map((d) => (
            <button key={d.file} role="menuitem" disabled={busy} onClick={() => start(d)}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-teal-50 disabled:opacity-50">
              <Monitor size={18} className="shrink-0 text-brand" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  {LABEL[d.platform] ?? d.platform}{d.platform === mine && <span className="ml-2 rounded-full bg-gold/30 px-1.5 py-0.5 text-[10px] font-bold uppercase text-teal-900">Your system</span>}
                </span>
                <span className="block truncate text-xs text-teal-600">{d.file} · {fmtBytes(d.size)}</span>
              </span>
            </button>
          ))}
          {job && (
            <div className="mx-1.5 mt-1 rounded-lg bg-teal-50 px-3 py-2.5" role="status" aria-live="polite">
              {job.error ? (
                <>
                  <p className="text-xs font-semibold text-rec">Download stopped: {job.error}</p>
                  <div className="mt-1.5 flex gap-3 text-xs font-semibold">
                    <button className="text-brand underline" onClick={() => start(job.d)}>Try again</button>
                    <a className="text-teal-700 underline" href={job.d.url} download>Direct link</a>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold text-teal-900">
                    {job.saved ? `Saved ${job.d.file} — open it from your Downloads.` : `Downloading ${job.d.file}… ${Math.floor((job.done / job.d.size) * 100)}%`}
                  </p>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-teal-100">
                    <div className="h-full rounded-full bg-gold transition-[width]" style={{ width: `${(job.done / job.d.size) * 100}%` }} />
                  </div>
                  <p className="mt-1 text-[11px] text-teal-600">
                    {fmtBytes(job.done)} of {fmtBytes(job.d.size)}
                    {busy && <button className="ml-2 font-semibold text-teal-700 underline" onClick={() => { abort.current?.abort(); setJob(null); }}>Cancel</button>}
                  </p>
                </>
              )}
            </div>
          )}
          <p className="px-3 pb-1 pt-2 text-[11px] leading-snug text-teal-600">Windows may show "Windows protected your PC": choose More info → Run anyway.</p>
        </div>
      )}
    </div>
  );
}
