import { useEffect, useRef, useState } from 'react';
import { Copy, Download, FileVideo, Film, FolderOpen, GripVertical, Link2, Loader2, X } from 'lucide-react';
import type { RecordingProject } from '../lib/types';
import type { Derived } from '../lib/render';
import { outputSize } from '../lib/render';
import { exportGif, exportMp4, type ExportResult } from '../lib/export';
import { announceShare, copyText, createShareLink, setDragFile, tryCopyFile } from '../lib/share';
import { linkEnabled, type ShareResult } from '../lib/desktop';
import { downloadBlob, fmtBytes, fmtTime } from '../lib/util';
import { desktop } from '../lib/desktop';
import { Button, Modal, Segmented, useToast } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  project: RecordingProject;
  screen: Blob;
  cam: Blob | null;
  derived: Derived;
}

export function ExportPanel({ open, onClose, project, screen, cam, derived }: Props) {
  const defShort = project.preset === '1280x720' ? 720 : 1080;
  const [format, setFormat] = useState<'mp4' | 'gif'>('mp4');
  const [short, setShort] = useState(defShort);
  const [fps, setFps] = useState(project.fps >= 60 ? 60 : 30);
  const [gifW, setGifW] = useState(800);
  const [gifFps, setGifFps] = useState(15);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState({ p: 0, label: '' });
  const [result, setResult] = useState<(ExportResult & { url: string; name: string }) | null>(null);
  const [shared, setShared] = useState<ShareResult | null>(null);
  const link = shared ? shared.url ?? shared.path ?? shared.remote ?? shared.where ?? '' : null;
  const [linkProg, setLinkProg] = useState<number | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const toast = useToast();

  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url); }, [result]);

  const dur = project.edits.trim[1] - project.edits.trim[0];
  const size = outputSize(project.edits, project.width, project.height, short);
  const gifH = Math.round((gifW * size.h) / size.w);

  const run = async () => {
    setBusy(true); setResult(null); setShared(null); setSavedPath(null);
    abort.current = new AbortController();
    const started = performance.now();
    try {
      const opts = { format, short, fps, gifFps, gifWidth: gifW, signal: abort.current.signal, onProgress: (p: number, label: string) => setProg({ p, label }) };
      const res = format === 'mp4' ? await exportMp4(project, screen, cam, derived, opts) : await exportGif(project, screen, cam, derived, opts);
      const name = `${project.name}.${res.ext}`;
      setResult({ ...res, url: URL.createObjectURL(res.blob), name });
      if (res.note) toast('info', res.note);
      toast('success', `Exported in ${((performance.now() - started) / 1000).toFixed(1)}s`);
    } catch (e) {
      const err = e as Error;
      if (err.message !== 'Export cancelled') { console.error(e); toast('error', `Export failed: ${err.message}`); }
    } finally { setBusy(false); }
  };

  // Uploads with a visible progress bar; reuses the link once made.
  const getLink = async (): Promise<ShareResult> => {
    if (!result) throw new Error('Nothing to share yet.');
    if (shared) return shared;
    setLinkProg(0);
    try {
      const r = await createShareLink(result.blob, (p) => setLinkProg(p), result.name);
      setShared(r);
      return r;
    } finally { setLinkProg(null); }
  };

  const copy = async () => {
    if (!result) return;
    if (await tryCopyFile(result.blob, result.name)) { toast('success', 'Copied the file. Paste it straight into your chat, email or ticket.'); return; }
    if (!linkEnabled) { toast('error', 'Couldn’t put the file on the clipboard. Use Save, or drag the file chip into a chat.'); return; }
    try {
      const r = await getLink();
      if (!r.url) { await announceShare(r, toast); return; }
      await copyText(r.url);
      toast('success', `This browser can’t put ${result.ext === 'gif' ? 'GIFs' : 'video'} on the clipboard, so Cast copied a share link instead. You can also drag the file chip into a chat.`);
    } catch (e) { toast('error', (e as Error).message); }
  };

  const makeLink = async () => {
    if (!result) return;
    try { await announceShare(await getLink(), toast); }
    catch (e) { toast('error', (e as Error).message); }
  };

  const save = async () => {
    if (!result) return;
    if (!desktop) { downloadBlob(result.blob, result.name); return; }
    const p = await desktop.saveFile(await result.blob.arrayBuffer(), result.name, project.folder, true);
    if (p) { setSavedPath(p); toast('success', 'Saved.'); }
  };

  return (
    <Modal open={open} onClose={() => { if (!busy) onClose(); }} wide>
      <div className="flex items-center justify-between border-b border-teal-100 px-6 py-4">
        <h2 className="flex items-center gap-2 text-lg font-bold text-teal-900"><Film size={20} className="text-brand" />Export</h2>
        <button onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-teal-600 hover:bg-teal-50 disabled:opacity-40" aria-label="Close"><X size={18} /></button>
      </div>
      <div className="grid gap-6 p-6 md:grid-cols-[1fr_1fr]">
        <div className="space-y-5">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">Format</h3>
            <Segmented className="mt-2 w-full" value={format} onChange={setFormat} options={[{ value: 'mp4', label: 'MP4 · H.264' }, { value: 'gif', label: 'Animated GIF' }]} />
          </div>
          {format === 'mp4' ? (
            <>
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">Resolution</h3>
                <Segmented className="mt-2 w-full" value={short} onChange={setShort} options={[{ value: 720, label: '720p' }, { value: 1080, label: '1080p' }, { value: 2160, label: '4K' }]} />
              </div>
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">Frame rate</h3>
                <Segmented className="mt-2 w-full" value={fps} onChange={setFps} options={[{ value: 30, label: '30 fps' }, { value: 60, label: '60 fps' }]} />
              </div>
            </>
          ) : (
            <>
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">Width</h3>
                <Segmented className="mt-2 w-full" value={gifW} onChange={setGifW} options={[480, 640, 800, 960].map((v) => ({ value: v, label: `${v}px` }))} />
              </div>
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">Frame rate</h3>
                <Segmented className="mt-2 w-full" value={gifFps} onChange={setGifFps} options={[10, 15, 20].map((v) => ({ value: v, label: `${v} fps` }))} />
              </div>
            </>
          )}
          <div className="rounded-xl bg-teal-50 p-3 text-sm text-teal-800">
            <div className="flex justify-between"><span>Output</span><span className="font-mono">{format === 'mp4' ? `${size.w}×${size.h} · ${fps} fps` : `${gifW}×${gifH} · ${gifFps} fps`}</span></div>
            <div className="mt-1 flex justify-between"><span>Length</span><span className="font-mono">{fmtTime(dur, true)}</span></div>
            {format === 'gif' && dur > 30 && <p className="mt-2 text-xs text-teal-600">GIFs over 30 seconds get large; trim first or use MP4.</p>}
          </div>
          {busy ? (
            <div>
              <div className="h-2 overflow-hidden rounded-full bg-teal-100"><div className="h-full rounded-full bg-gradient-to-r from-brand to-gold transition-all" style={{ width: `${Math.round(prog.p * 100)}%` }} /></div>
              <div className="mt-2 flex items-center justify-between text-xs text-teal-700">
                <span className="flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" />{prog.label || 'Preparing…'}</span>
                <button onClick={() => abort.current?.abort()} className="font-semibold text-rec hover:underline">Cancel</button>
              </div>
            </div>
          ) : (
            <Button variant="gold" size="lg" className="w-full" onClick={run}><FileVideo size={18} />Export {format.toUpperCase()}</Button>
          )}
        </div>

        <div className="flex flex-col">
          <div className="checker flex aspect-video items-center justify-center overflow-hidden rounded-xl">
            {result ? (
              result.ext === 'gif'
                ? <img src={result.url} alt="Exported GIF" className="max-h-full max-w-full" />
                : <video src={result.url} controls className="max-h-full max-w-full" />
            ) : (
              <span className="text-sm text-teal-200">{busy ? 'Rendering…' : 'Your export appears here'}</span>
            )}
          </div>
          {result && (
            <>
              <div
                draggable
                onDragStart={(e) => setDragFile(e, result.blob, result.name, result.url)}
                className="mt-3 flex cursor-grab items-center gap-2 rounded-xl border border-dashed border-teal-200 bg-white px-3 py-2 text-sm active:cursor-grabbing"
                title="Drag this into a chat, a ticket or a folder"
              >
                <GripVertical size={16} className="text-teal-400" />
                <span className="truncate font-semibold text-teal-900">{result.name}</span>
                <span className="ml-auto shrink-0 font-mono text-xs text-teal-600">{fmtBytes(result.blob.size)}</span>
              </div>
              <div className={`mt-3 grid gap-2 ${linkEnabled ? 'grid-cols-3' : 'grid-cols-2'}`}>
                <Button variant="gold" size="sm" onClick={copy} disabled={linkProg !== null}><Copy size={14} />Copy</Button>
                <Button variant="outline" size="sm" onClick={save}><Download size={14} />Save</Button>
                {linkEnabled && (
                  <Button variant="outline" size="sm" onClick={makeLink} disabled={linkProg !== null}>
                    {linkProg !== null ? <><Loader2 size={14} className="animate-spin" />Link…</> : <><Link2 size={14} />Link</>}
                  </Button>
                )}
              </div>
              {linkProg !== null && (
                <div className="mt-3" role="status">
                  <div className="h-2 overflow-hidden rounded-full bg-teal-100"><div className="h-full rounded-full bg-gradient-to-r from-brand to-gold transition-all" style={{ width: `${Math.max(4, Math.round(linkProg * 100))}%` }} /></div>
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-teal-700">
                    <Loader2 size={13} className="animate-spin" />
                    {linkProg < 0.999 ? `Generating link… uploading ${Math.round(linkProg * 100)}% of ${fmtBytes(result.blob.size)}` : 'Generating link… finishing up'}
                  </p>
                </div>
              )}
              {link && <p className="mt-2 break-all rounded-lg bg-teal-50 px-2 py-1.5 font-mono text-xs text-teal-800">{link}</p>}
              {savedPath && (
                <button onClick={() => desktop?.showItemInFolder(savedPath)} className="mt-2 flex w-full items-center gap-1.5 truncate rounded-lg bg-teal-50 px-2 py-1.5 text-left font-mono text-xs text-teal-800 hover:bg-teal-100">
                  <FolderOpen size={13} className="shrink-0 text-brand" /><span className="truncate">{savedPath}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
