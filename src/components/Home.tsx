import { useEffect, useState } from 'react';
import { AppWindow, Crop, ImagePlus, Monitor, Timer, Trash2, Video, Wand2, Camera, Clipboard, Folder, FolderInput, FolderOpen, FolderPlus, Pencil, Star, ChevronRight, ChevronLeft, Check, X, ArrowDownUp } from 'lucide-react';
import { go, saveScreenshot, type ShotMode } from '../App';
import { RECENT_FOLDER, ROOT_FOLDER, db, folderName, folderOf, folders, inFolder, storageEstimate } from '../lib/db';
import { GetDesktopApp } from './GetDesktopApp';
import { desktop } from '../lib/desktop';
import type { LibraryItem } from '../lib/types';
import { fmtBytes, fmtTime } from '../lib/util';
import { Button, Kbd, Segmented, askConfirm, askText, useToast } from './ui';

export function Home({ onShot, busy }: { onShot: (m: ShotMode, delay?: number) => void; busy: boolean }) {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [delay, setDelay] = useState(0);
  const [filter, setFilter] = useState<'all' | 'recording' | 'screenshot'>('all');
  const [usage, setUsage] = useState<string>('');
  const [drag, setDrag] = useState(false);
  const [folderList, setFolderList] = useState<string[]>([ROOT_FOLDER, RECENT_FOLDER]);
  const [current, setCurrent] = useState<string>(() => sessionStorage.getItem('cast.folder') || RECENT_FOLDER);
  const [defFolder, setDefFolder] = useState(RECENT_FOLDER);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [hot, setHot] = useState<Record<string, string> | null>(null);
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const [sort, setSort] = useState<SortKey>(() => (localStorage.getItem('cast.sort') as SortKey) || 'new');
  const [perPage, setPerPage] = useState<number>(() => Number(localStorage.getItem('cast.perPage')) || 24);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [bulkMove, setBulkMove] = useState(false);
  const toast = useToast();
  useEffect(() => { desktop?.getSettings().then((s) => setHot(s.hotkeys)); }, []);

  useEffect(() => { sessionStorage.setItem('cast.folder', current); }, [current]);

  const refresh = () => {
    db.listItems().then((l) => { setItems(l); setSelected((sel) => new Set([...sel].filter((id) => l.some((i) => i.id === id)))); });
    db.sizes().then(setSizes).catch(() => {});
    folders.list().then((l) => { setFolderList(l); setCurrent((c) => (l.includes(c) ? c : RECENT_FOLDER)); });
    folders.getDefault().then(setDefFolder);
    storageEstimate().then((e) => e?.usage !== undefined && setUsage(`${fmtBytes(e.usage)} used of ${fmtBytes(e.quota ?? 0)}`));
  };
  useEffect(refresh, []);

  const importImage = async (file: Blob, name?: string) => {
    try {
      const bmp = await createImageBitmap(file);
      const id = await saveScreenshot(bmp, bmp.width, bmp.height, name);
      go({ name: 'annotate', id });
    } catch { toast('error', 'That file is not an image Cast can open.'); }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (f) { e.preventDefault(); importImage(f, 'Pasted image'); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const remove = async (it: LibraryItem) => {
    if (!(await askConfirm(`Delete “${it.name}”?`, { body: 'This cannot be undone.', ok: 'Delete', danger: true }))) return;
    await db.deleteItem(it.id);
    refresh();
  };

  const sizeOf = (it: LibraryItem) => sizes[it.id] ?? 0;
  const shown = items
    .filter((i) => (filter === 'all' || i.kind === filter) && inFolder(folderOf(i), current))
    .sort(SORTS[sort].cmp(sizeOf));
  const pages = Math.max(1, Math.ceil(shown.length / perPage));
  const pg = Math.min(page, pages - 1);
  const pageItems = shown.slice(pg * perPage, (pg + 1) * perPage);
  useEffect(() => { setPage(0); }, [current, filter, sort, perPage]);
  useEffect(() => { localStorage.setItem('cast.sort', sort); localStorage.setItem('cast.perPage', String(perPage)); }, [sort, perPage]);
  useEffect(() => { setSelected(new Set()); setAnchor(null); setBulkMove(false); }, [current, filter]);

  // Selection: click the check box (or the card, once something is selected); Shift selects a range.
  const selecting = selected.size > 0;
  const toggleSel = (id: string, range: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (range && anchor) {
        const ids = shown.map((i) => i.id);
        const a = ids.indexOf(anchor), b = ids.indexOf(id);
        if (a >= 0 && b >= 0) { for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x); return next; }
      }
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setAnchor(id);
  };
  const clearSel = () => { setSelected(new Set()); setAnchor(null); setBulkMove(false); };
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') clearSel();
      else if (e.key === 'Delete') { e.preventDefault(); removeSelected(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const removeSelected = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    if (!(await askConfirm(`Delete ${ids.length} item${ids.length === 1 ? '' : 's'}?`, { body: 'This cannot be undone.', ok: 'Delete', danger: true }))) return;
    await act(async () => { for (const id of ids) await db.deleteItem(id); });
    clearSel();
    toast('success', `Deleted ${ids.length} item${ids.length === 1 ? '' : 's'}.`);
  };
  const moveSelected = async (f: string) => {
    const ids = [...selected];
    await act(async () => { for (const id of ids) await folders.move(id, f); });
    clearSel();
    toast('success', `Moved ${ids.length} item${ids.length === 1 ? '' : 's'} to ${f}`);
  };
  const countIn = (f: string) => items.filter((i) => inFolder(folderOf(i), f)).length;

  const act = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { toast('error', (e as Error).message); } refresh(); };
  const newFolder = async () => {
    const parent = current === RECENT_FOLDER ? ROOT_FOLDER : current;   // Recent is an inbox; new folders sit beside it
    const name = await askText('New folder', { label: `Inside ${parent}`, ok: 'Create' });
    if (name) act(async () => setCurrent(await folders.create(parent, name)));
  };
  const renameFolder = async (f: string) => {
    const name = await askText('Rename folder', { value: folderName(f), ok: 'Rename' });
    if (name && name !== folderName(f)) act(async () => setCurrent(await folders.rename(f, name)));
  };
  const deleteFolder = async (f: string) => {
    const n = countIn(f);
    if (await askConfirm(`Delete folder “${f}”?`, { body: n ? `Its ${n} item${n === 1 ? '' : 's'} will move to ${RECENT_FOLDER}.` : 'The folder is empty.', ok: 'Delete', danger: true })) act(async () => { await folders.remove(f); setCurrent(RECENT_FOLDER); });
  };
  const moveTo = (id: string, f: string) => act(async () => { await folders.move(id, f); setMoving(null); toast('success', `Moved to ${f}`); });
  const shot = (mode: ShotMode, icon: React.ReactNode, title: string, hint: string, key: string) => (
    <button
      disabled={busy}
      onClick={() => onShot(mode, delay)}
      className="group flex flex-col items-start gap-3 rounded-2xl border border-teal-100 bg-white p-4 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-brand hover:shadow-md disabled:opacity-50"
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-brand transition-colors group-hover:bg-brand group-hover:text-gold">{icon}</span>
      <span>
        <span className="block font-semibold text-teal-900">{title}</span>
        <span className="block text-xs text-teal-600">{hint}</span>
      </span>
      <span className="mt-auto">{(hot ? (hot[mode === 'monitor' ? 'fullscreen' : mode] ?? '').split('+') : ['Alt', key]).filter(Boolean).map((k) => <Kbd key={k}>{k}</Kbd>)}</span>
    </button>
  );

  return (
    <div
      className={`scroll-thin h-full overflow-auto ${drag ? 'ring-4 ring-inset ring-gold' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) importImage(f, f.name); }}
    >
      <div className="mx-auto max-w-6xl px-6 py-8">
        <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
          {/* Record hero */}
          <div className="relative overflow-hidden rounded-3xl bg-brand p-7 text-white shadow-lg">
            <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-gold/25 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 left-10 h-64 w-64 rounded-full bg-teal-400/20 blur-3xl" />
            <img src="/cast-camera-transparent.png" alt="" className="pointer-events-none absolute -right-6 bottom-0 w-52 opacity-90 drop-shadow-2xl" />
            <div className="relative max-w-sm">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-teal-100">
                <span className="rec-dot h-2 w-2 rounded-full bg-rec" /> Screen recorder
              </span>
              <h1 className="mt-4 text-3xl font-bold leading-tight">Record a walkthrough.<br /><span className="text-gold">Polish happens for you.</span></h1>
              <p className="mt-3 text-sm text-teal-100">Auto-zoom on clicks, smooth cursor, branded framing, webcam bubble and keystroke badges — then export MP4 or GIF.</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Button variant="gold" size="lg" onClick={() => go({ name: 'record' })}><Video size={20} />New recording</Button>
                <GetDesktopApp variant="hero" />
              </div>
            </div>
          </div>

          {/* Screenshot quick actions */}
          <div className="rounded-3xl border border-teal-100 bg-teal-50/60 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-bold text-teal-900"><Camera size={18} className="text-brand" />Screenshot</h2>
              <div className="flex items-center gap-2 text-xs text-teal-700">
                <Timer size={14} />
                <Segmented value={delay} onChange={setDelay} options={[{ value: 0, label: 'Now' }, { value: 3, label: '3s' }, { value: 5, label: '5s' }, { value: 10, label: '10s' }]} />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {shot('region', <Crop size={20} />, 'Region', 'Crosshair select', 'S')}
              {shot('monitor', <Monitor size={20} />, 'Full screen', 'Whole display', 'F')}
              {shot('window', <AppWindow size={20} />, 'Window', 'One app window', 'W')}
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-dashed border-teal-200 bg-white/70 px-3 py-2.5 text-xs text-teal-700">
              <ImagePlus size={16} className="text-brand" />
              <span>Drop an image here or paste with <Kbd>Ctrl</Kbd> <Kbd>V</Kbd> to annotate it.</span>
              <label className="ml-auto cursor-pointer font-semibold text-brand hover:underline">
                Browse<input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && importImage(e.target.files[0], e.target.files[0].name)} />
              </label>
            </div>
          </div>
        </div>

        {/* Home: folders + captures */}
        <div className="mt-9 grid gap-6 md:grid-cols-[220px_1fr]">
          <nav aria-label="Folders" className="md:sticky md:top-4 md:self-start">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-teal-700">Folders</h2>
              <button onClick={newFolder} className="rounded-lg p-1 text-brand hover:bg-teal-100" title={`New folder in ${current === RECENT_FOLDER ? ROOT_FOLDER : current}`} aria-label="New folder"><FolderPlus size={16} /></button>
            </div>
            <ul className="space-y-0.5">
              {folderList.map((f) => {
                const depth = f.split('/').length - 1;
                const active = f === current;
                return (
                  <li key={f}>
                    <div
                      onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-cast-item')) { e.preventDefault(); setDropOn(f); } }}
                      onDragLeave={() => setDropOn((d) => (d === f ? null : d))}
                      onDrop={(e) => { const ids = e.dataTransfer.getData('application/x-cast-item').split(',').filter(Boolean); setDropOn(null); if (ids.length) { e.preventDefault(); e.stopPropagation(); if (ids.length === 1) moveTo(ids[0], f); else act(async () => { for (const id of ids) await folders.move(id, f); clearSel(); toast('success', `Moved ${ids.length} items to ${f}`); }); } }}
                      className={`group/f flex items-center gap-1 rounded-lg pr-1 text-sm ${active ? 'bg-brand text-white' : 'text-teal-800 hover:bg-teal-100'} ${dropOn === f ? 'ring-2 ring-gold' : ''}`}
                    >
                      <button onClick={() => setCurrent(f)} className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5" style={{ paddingLeft: 8 + depth * 14 }}>
                        {depth > 0 && <ChevronRight size={12} className={active ? 'text-teal-200' : 'text-teal-400'} />}
                        {active ? <FolderOpen size={15} className="shrink-0 text-gold" /> : <Folder size={15} className="shrink-0 text-brand" />}
                        <span className="truncate font-semibold">{folderName(f)}</span>
                        {f === defFolder && <Star size={11} className="shrink-0 fill-gold text-gold" aria-label="Default folder" />}
                        <span className={`ml-auto pl-1 text-xs ${active ? 'text-teal-100' : 'text-teal-500'}`}>{countIn(f)}</span>
                      </button>
                      {f !== ROOT_FOLDER && (
                        <span className="hidden items-center group-hover/f:flex">
                          {f !== defFolder && <button onClick={() => act(async () => { await folders.setDefault(f); toast('success', `New captures now go to ${f}`); })} className="rounded p-0.5 opacity-70 hover:opacity-100" title="Save new captures here"><Star size={12} /></button>}
                          {f !== RECENT_FOLDER && <button onClick={() => renameFolder(f)} className="rounded p-0.5 opacity-70 hover:opacity-100" title="Rename"><Pencil size={12} /></button>}
                          {f !== RECENT_FOLDER && <button onClick={() => deleteFolder(f)} className="rounded p-0.5 opacity-70 hover:opacity-100" title="Delete folder"><Trash2 size={12} /></button>}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-teal-600">New captures go to <b className="text-teal-800">{defFolder}</b>. Drag a card onto a folder to move it. Tick cards to move or delete several at once.</p>
          </nav>

          <section className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-lg font-bold text-teal-900">
                {current.split('/').map((part, i, arr) => (
                  <span key={i} className="flex items-center gap-2">
                    {i > 0 && <ChevronRight size={16} className="text-teal-400" />}
                    <button onClick={() => setCurrent(arr.slice(0, i + 1).join('/'))} className={i === arr.length - 1 ? '' : 'text-teal-600 hover:underline'}>{part}</button>
                  </span>
                ))}
              </h2>
              <div className="flex flex-wrap items-center gap-3">
                {usage && <span className="hidden text-xs text-teal-600 xl:inline">{usage}</span>}
                <label className="flex items-center gap-1.5 text-xs font-semibold text-teal-700">
                  <ArrowDownUp size={14} className="text-brand" /><span className="sr-only">Sort by</span>
                  <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="rounded-lg border border-teal-100 bg-white px-2 py-1.5 text-xs font-semibold text-teal-900">
                    {(Object.keys(SORTS) as SortKey[]).map((k) => <option key={k} value={k}>{SORTS[k].label}</option>)}
                  </select>
                </label>
                <Segmented value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'recording', label: 'Recordings' }, { value: 'screenshot', label: 'Screenshots' }]} />
              </div>
            </div>
            {selecting && (
              <div className="relative mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-brand px-3 py-2 text-sm text-white" role="toolbar" aria-label="Selected items">
                <span className="font-semibold">{selected.size} selected</span>
                <button onClick={() => setSelected(new Set(shown.map((i) => i.id)))} className="rounded-lg px-2 py-1 text-xs font-semibold text-teal-100 hover:bg-white/10">Select all {shown.length}</button>
                <span className="ml-auto flex items-center gap-2">
                  <Button size="sm" variant="dark" onClick={() => setBulkMove((m) => !m)}><FolderInput size={14} />Move to…</Button>
                  <Button size="sm" variant="danger" onClick={removeSelected}><Trash2 size={14} />Delete</Button>
                  <button onClick={clearSel} className="rounded-lg p-1.5 hover:bg-white/10" aria-label="Clear selection" title="Clear selection (Esc)"><X size={16} /></button>
                </span>
                {bulkMove && (
                  <div className="absolute right-12 top-full z-20 mt-1 w-60 rounded-xl border border-teal-100 bg-white p-1.5 text-teal-800 shadow-xl" role="menu">
                    <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-teal-600">Move {selected.size} to</p>
                    {folderList.filter((f) => f !== ROOT_FOLDER).map((f) => (
                      <button key={f} role="menuitem" onClick={() => moveSelected(f)} className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-teal-50">
                        <Folder size={13} className="shrink-0 text-brand" /><span className="truncate">{f.replace(/^Cast\//, '')}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {shown.length === 0 ? (
              <div className="mt-4 flex flex-col items-center rounded-2xl border border-dashed border-teal-200 bg-white px-6 py-14 text-center">
                <img src="/cast-camera-transparent.png" alt="" className="w-24 opacity-90" />
                <p className="mt-4 font-semibold text-teal-900">{items.length ? 'This folder is empty' : 'Nothing captured yet'}</p>
                <p className="mt-1 text-sm text-teal-600">{items.length ? 'Drag captures here from another folder, or make this the default folder for new captures.' : 'Recordings and screenshots stay on this device until you delete them.'}</p>
                <div className="mt-4 flex gap-2">
                  <Button variant="outline" onClick={() => onShot('region', delay)}><Clipboard size={16} />Take a screenshot</Button>
                  <Button onClick={() => go({ name: 'record' })}><Video size={16} />Start recording</Button>
                </div>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
                {pageItems.map((it) => {
                  const isSel = selected.has(it.id);
                  return (
                  <div key={it.id} draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-cast-item', isSel ? [...selected].join(',') : it.id); e.dataTransfer.effectAllowed = 'move'; }}
                    className={`group relative overflow-visible rounded-2xl border bg-white shadow-sm transition-all hover:border-brand hover:shadow-md ${isSel ? 'border-brand ring-2 ring-brand' : 'border-teal-100'}`}>
                    <button
                      role="checkbox" aria-checked={isSel} aria-label={`Select ${it.name}`} title="Select (Shift-click for a range)"
                      onClick={(e) => toggleSel(it.id, e.shiftKey)}
                      className={`absolute right-2 top-2 z-[5] flex h-6 w-6 items-center justify-center rounded-md border-2 transition-opacity ${isSel ? 'border-gold bg-gold text-teal-900 opacity-100' : `border-white bg-teal-900/40 text-transparent hover:bg-teal-900/60 ${selecting ? 'opacity-100' : 'opacity-0 focus:opacity-100 group-hover:opacity-100'}`}`}
                    ><Check size={14} strokeWidth={3} /></button>
                    <button className="relative block aspect-video w-full overflow-hidden rounded-t-2xl bg-teal-900"
                      onClick={(e) => (selecting || e.shiftKey || e.ctrlKey || e.metaKey ? toggleSel(it.id, e.shiftKey) : go(it.kind === 'recording' ? { name: 'polish', id: it.id } : { name: 'annotate', id: it.id }))}>
                      {it.thumb ? <img src={it.thumb} alt="" draggable={false} className="h-full w-full object-contain" /> : <span className="flex h-full items-center justify-center text-teal-200"><Video /></span>}
                      <span className={`absolute left-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${it.kind === 'recording' ? 'bg-gold text-teal-900' : 'bg-white/90 text-brand'}`}>
                        {it.kind === 'recording' ? <><Video size={11} />{fmtTime(it.duration)}</> : <><Camera size={11} />{it.width}×{it.height}</>}
                      </span>
                      <span className={`absolute inset-0 flex items-center justify-center bg-teal-900/0 opacity-0 transition-all ${selecting ? '' : 'group-hover:bg-teal-900/45 group-hover:opacity-100'}`}>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-brand"><Wand2 size={13} />{it.kind === 'recording' ? 'Polish & export' : 'Annotate'}</span>
                      </span>
                    </button>
                    <div className="flex items-center gap-1 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-teal-900">{it.name}</p>
                        <p className="truncate text-xs text-teal-600">{current === folderOf(it) ? new Date(it.createdAt).toLocaleString() : folderOf(it)}{sizeOf(it) ? ` · ${fmtBytes(sizeOf(it))}` : ''}</p>
                      </div>
                      <button onClick={() => setMoving(moving === it.id ? null : it.id)} className="rounded-lg p-1.5 text-teal-400 hover:bg-teal-50 hover:text-brand" aria-label="Move to folder" title="Move to folder"><FolderInput size={15} /></button>
                      <button onClick={() => remove(it)} className="rounded-lg p-1.5 text-teal-400 hover:bg-red-50 hover:text-rec" aria-label="Delete"><Trash2 size={15} /></button>
                    </div>
                    {moving === it.id && (
                      <div className="absolute bottom-12 right-2 z-10 w-56 rounded-xl border border-teal-100 bg-white p-1.5 shadow-xl" role="menu">
                        <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-teal-600">Move to</p>
                        {folderList.filter((f) => f !== ROOT_FOLDER).map((f) => (
                          <button key={f} role="menuitem" disabled={f === folderOf(it)} onClick={() => moveTo(it.id, f)} className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-sm text-teal-800 hover:bg-teal-50 disabled:opacity-40">
                            <Folder size={13} className="shrink-0 text-brand" /><span className="truncate">{f.replace(/^Cast\//, '')}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
            {shown.length > 0 && (
              <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-teal-700" aria-label="Pages">
                <span>{pg * perPage + 1}–{Math.min(shown.length, (pg + 1) * perPage)} of {shown.length}</span>
                {pages > 1 && (
                  <span className="flex items-center gap-1">
                    <button onClick={() => setPage(pg - 1)} disabled={pg === 0} className="rounded-lg p-1.5 hover:bg-teal-100 disabled:opacity-30" aria-label="Previous page"><ChevronLeft size={16} /></button>
                    {pageList(pg, pages).map((n, i) => n < 0
                      ? <span key={`gap${i}`} className="px-1">…</span>
                      : <button key={n} onClick={() => setPage(n)} aria-current={n === pg ? 'page' : undefined} className={`h-7 min-w-7 rounded-lg px-2 font-semibold ${n === pg ? 'bg-brand text-white' : 'hover:bg-teal-100'}`}>{n + 1}</button>)}
                    <button onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} className="rounded-lg p-1.5 hover:bg-teal-100 disabled:opacity-30" aria-label="Next page"><ChevronRight size={16} /></button>
                  </span>
                )}
                <label className="ml-auto flex items-center gap-1.5">Per page
                  <select value={perPage} onChange={(e) => setPerPage(Number(e.target.value))} className="rounded-lg border border-teal-100 bg-white px-1.5 py-1 font-semibold text-teal-900">
                    {[12, 24, 48, 96].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

type SortKey = 'new' | 'old' | 'az' | 'za' | 'big' | 'small';
const byName = (a: LibraryItem, b: LibraryItem) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const SORTS: Record<SortKey, { label: string; cmp: (size: (i: LibraryItem) => number) => (a: LibraryItem, b: LibraryItem) => number }> = {
  new: { label: 'Newest first', cmp: () => (a, b) => b.createdAt - a.createdAt },
  old: { label: 'Oldest first', cmp: () => (a, b) => a.createdAt - b.createdAt },
  az: { label: 'Name A–Z', cmp: () => byName },
  za: { label: 'Name Z–A', cmp: () => (a, b) => byName(b, a) },
  big: { label: 'Largest first', cmp: (size) => (a, b) => size(b) - size(a) || b.createdAt - a.createdAt },
  small: { label: 'Smallest first', cmp: (size) => (a, b) => size(a) - size(b) || b.createdAt - a.createdAt },
};

/** Page numbers to show: first, last, and two either side of the current one (-1 marks a gap). */
function pageList(cur: number, total: number) {
  const keep = new Set([0, total - 1, cur - 2, cur - 1, cur, cur + 1, cur + 2].filter((n) => n >= 0 && n < total));
  const out: number[] = [];
  [...keep].sort((a, b) => a - b).forEach((n, i, arr) => { if (i && n - arr[i - 1] > 1) out.push(-1); out.push(n); });
  return out;
}
