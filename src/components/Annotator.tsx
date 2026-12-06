import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowUpRight, Circle, Copy, Download, Droplets, Grid3x3, Highlighter, Link2, Minus, MousePointer2, Pencil, Pin, Plus,
  Redo2, Square, Sun, Trash2, Type, Undo2, Hash, Loader2,
} from 'lucide-react';
import { go } from '../App';
import { db } from '../lib/db';
import { ANNOTATION_COLORS, BRAND } from '../lib/brand';
import { type Shape, type Tool, bounds, drawShapes, hitTest, isBox, moveShape, normBox, textMetrics } from '../lib/annotate';
import type { ScreenshotItem } from '../lib/types';
import { canvasToBlob, downloadBlob, makeThumb, modKey, uid } from '../lib/util';
import { announceShare, copyImage, createShareLink } from '../lib/share';
import { linkEnabled } from '../lib/desktop';
import { pinImage } from '../lib/pins';
import { desktop } from '../lib/desktop';
import { IconButton, Button, useToast } from './ui';

const TOOLS: { id: Tool; icon: React.ReactNode; label: string; key: string }[] = [
  { id: 'select', icon: <MousePointer2 size={18} />, label: 'Select / move', key: 'V' },
  { id: 'arrow', icon: <ArrowUpRight size={18} />, label: 'Arrow', key: 'A' },
  { id: 'rect', icon: <Square size={18} />, label: 'Rectangle', key: 'R' },
  { id: 'ellipse', icon: <Circle size={18} />, label: 'Ellipse', key: 'E' },
  { id: 'pen', icon: <Pencil size={18} />, label: 'Pen', key: 'P' },
  { id: 'marker', icon: <Highlighter size={18} />, label: 'Highlighter', key: 'H' },
  { id: 'text', icon: <Type size={18} />, label: 'Text callout', key: 'T' },
  { id: 'step', icon: <Hash size={18} />, label: 'Step number', key: 'N' },
  { id: 'pixelate', icon: <Grid3x3 size={18} />, label: 'Pixelate (redact)', key: 'X' },
  { id: 'blur', icon: <Droplets size={18} />, label: 'Blur (redact)', key: 'B' },
  { id: 'spotlight', icon: <Sun size={18} />, label: 'Spotlight', key: 'S' },
];

type Drag =
  | { kind: 'create'; shape: Shape; ox: number; oy: number }
  | { kind: 'move'; id: string; lx: number; ly: number; moved: boolean }
  | { kind: 'handle'; id: string; handle: string };

export function Annotator({ id }: { id: string }) {
  const [item, setItem] = useState<ScreenshotItem | null>(null);
  const [base, setBase] = useState<HTMLCanvasElement | null>(null);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [past, setPast] = useState<Shape[][]>([]);
  const [future, setFuture] = useState<Shape[][]>([]);
  const [tool, setTool] = useState<Tool>('arrow');
  const [color, setColor] = useState<string>(BRAND.red);
  const [width, setWidth] = useState(6);
  const [fontSize, setFontSize] = useState(28);
  const [fill, setFill] = useState(false);
  const [boxed, setBoxed] = useState(true);
  const [strength, setStrength] = useState(14);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number | null>(null); // null = fit
  const [fit, setFit] = useState(1);
  const [draft, setDraft] = useState<Shape | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const toast = useToast();

  // Load
  useEffect(() => {
    (async () => {
      const it = await db.getItem<ScreenshotItem>(id);
      const blob = await db.getBlob(`${id}:image`);
      if (!it || !blob) { toast('error', 'Screenshot not found.'); go({ name: 'home' }); return; }
      const bmp = await createImageBitmap(blob);
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      setItem(it); setBase(c);
      const saved = await db.getJSON<Shape[]>(`${id}:annotations`);
      if (saved) setShapes(saved);
    })();
  }, [id, toast]);

  // Fit to view
  useEffect(() => {
    if (!base || !wrapRef.current) return;
    const ro = new ResizeObserver(() => {
      const r = wrapRef.current!.getBoundingClientRect();
      setFit(Math.min(1, (r.width - 64) / base.width, (r.height - 64) / base.height));
    });
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [base]);
  const scale = zoom ?? fit;

  // Persist annotations (debounced)
  useEffect(() => {
    if (!base) return;
    const t = setTimeout(() => db.putJSON(`${id}:annotations`, shapes), 400);
    return () => clearTimeout(t);
  }, [shapes, id, base]);

  const all = draft ? [...shapes, draft] : shapes;

  // Render
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !base) return;
    c.width = base.width; c.height = base.height;
    const ctx = c.getContext('2d')!;
    drawShapes(ctx, base, base.width, base.height, all.filter((s) => s.id !== editing || s.type !== 'text'));
    const sel = all.find((s) => s.id === selected);
    if (sel) {
      const b = bounds(ctx, sel);
      const px = 1 / scale;
      ctx.save();
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = BRAND.gold;
      ctx.strokeRect(b.x - 4 * px, b.y - 4 * px, b.w + 8 * px, b.h + 8 * px);
      ctx.setLineDash([]);
      for (const h of handlesOf(sel, ctx)) {
        ctx.fillStyle = '#fff'; ctx.strokeStyle = BRAND.teal; ctx.lineWidth = 2 * px;
        ctx.beginPath(); ctx.arc(h.x, h.y, 5 * px, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  }, [all, base, selected, editing, scale]);

  const commit = useCallback((next: Shape[]) => {
    setPast((p) => [...p.slice(-80), shapes]);
    setFuture([]);
    setShapes(next);
  }, [shapes]);

  const undo = () => { if (!past.length) return; setFuture((f) => [shapes, ...f]); setShapes(past[past.length - 1]); setPast((p) => p.slice(0, -1)); setSelected(null); };
  const redo = () => { if (!future.length) return; setPast((p) => [...p, shapes]); setShapes(future[0]); setFuture((f) => f.slice(1)); };

  const toImg = (e: React.PointerEvent | React.MouseEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };

  function handlesOf(s: Shape, ctx?: CanvasRenderingContext2D | null) {
    if (s.type === 'arrow') return [{ id: 'p1', x: s.x1, y: s.y1 }, { id: 'p2', x: s.x2, y: s.y2 }];
    if (isBox(s)) {
      const b = normBox(s);
      return [{ id: 'nw', x: b.x, y: b.y }, { id: 'ne', x: b.x + b.w, y: b.y }, { id: 'sw', x: b.x, y: b.y + b.h }, { id: 'se', x: b.x + b.w, y: b.y + b.h }];
    }
    if (s.type === 'step' && ctx) return [{ id: 'size', x: s.x + s.size, y: s.y + s.size }];
    return [];
  }

  const nextStep = () => shapes.filter((s) => s.type === 'step').reduce((m, s) => Math.max(m, (s as { n: number }).n), 0) + 1;

  const onDown = (e: React.PointerEvent) => {
    if (!base || e.button !== 0) return;
    e.preventDefault(); // keep focus where it is (e.g. a text box that is about to open)
    if (editing) { setEditing(null); return; }
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toImg(e);
    const ctx = canvasRef.current!.getContext('2d')!;
    const tol = 6 / scale;

    // handles of the selected shape take priority
    const sel = shapes.find((s) => s.id === selected);
    if (sel) {
      const h = handlesOf(sel, ctx).find((h) => Math.hypot(h.x - p.x, h.y - p.y) < 9 / scale);
      if (h) { drag.current = { kind: 'handle', id: sel.id, handle: h.id }; setPast((pp) => [...pp, shapes]); setFuture([]); return; }
    }
    if (tool === 'select') {
      const hit = hitTest(ctx, shapes, p.x, p.y, tol);
      setSelected(hit?.id ?? null);
      if (hit) { drag.current = { kind: 'move', id: hit.id, lx: p.x, ly: p.y, moved: false }; setPast((pp) => [...pp, shapes]); setFuture([]); }
      return;
    }
    const sid = uid();
    let shape: Shape;
    const w = width;
    switch (tool) {
      case 'arrow': shape = { id: sid, type: 'arrow', color, width: w, x1: p.x, y1: p.y, x2: p.x, y2: p.y }; break;
      case 'rect': case 'ellipse': shape = { id: sid, type: tool, color, width: w, x: p.x, y: p.y, w: 0, h: 0, fill }; break;
      case 'pen': case 'marker': shape = { id: sid, type: tool, color: tool === 'marker' && color === BRAND.red ? BRAND.gold : color, width: w, pts: [p.x, p.y] }; break;
      case 'pixelate': case 'blur': case 'spotlight': shape = { id: sid, type: tool, color, width: w, x: p.x, y: p.y, w: 0, h: 0, strength }; break;
      case 'step': {
        const s: Shape = { id: sid, type: 'step', color: BRAND.gold, width: w, x: p.x, y: p.y, n: nextStep(), size: Math.max(14, fontSize * 0.75) };
        commit([...shapes, s]); setSelected(sid); return;
      }
      case 'text': {
        const s: Shape = { id: sid, type: 'text', color: boxed ? (color === BRAND.red ? BRAND.teal : color) : color, width: w, x: p.x, y: p.y - fontSize * 0.6, text: '', size: fontSize, boxed };
        commit([...shapes, s]); setSelected(sid); setEditing(sid); return;
      }
      default: return;
    }
    drag.current = { kind: 'create', shape, ox: p.x, oy: p.y };
    setDraft(shape);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toImg(e);
    if (d.kind === 'create') {
      let s = d.shape;
      if (s.type === 'arrow') s = { ...s, x2: p.x, y2: p.y };
      else if (s.type === 'pen' || s.type === 'marker') s = { ...s, pts: [...s.pts, p.x, p.y] };
      else if (isBox(s)) {
        let w = p.x - d.ox, h = p.y - d.oy;
        if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w) * m; h = Math.sign(h) * m; }
        s = { ...s, w, h } as Shape;
      }
      d.shape = s;
      setDraft(s);
    } else if (d.kind === 'move') {
      const dx = p.x - d.lx, dy = p.y - d.ly;
      d.lx = p.x; d.ly = p.y; d.moved = true;
      setShapes((ss) => ss.map((s) => (s.id === d.id ? moveShape(s, dx, dy) : s)));
    } else if (d.kind === 'handle') {
      setShapes((ss) => ss.map((s) => {
        if (s.id !== d.id) return s;
        if (s.type === 'arrow') return d.handle === 'p1' ? { ...s, x1: p.x, y1: p.y } : { ...s, x2: p.x, y2: p.y };
        if (s.type === 'step') return { ...s, size: Math.max(8, Math.hypot(p.x - s.x, p.y - s.y) / Math.SQRT2) };
        if (isBox(s)) {
          const b = normBox(s);
          let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
          if (d.handle.includes('n')) y0 = p.y; if (d.handle.includes('s')) y1 = p.y;
          if (d.handle.includes('w')) x0 = p.x; if (d.handle.includes('e')) x1 = p.x;
          return { ...s, x: x0, y: y0, w: x1 - x0, h: y1 - y0 } as Shape;
        }
        return s;
      }));
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'create') {
      setDraft(null);
      let s = d.shape;
      if (isBox(s)) s = normBox(s) as Shape;
      const b = bounds(canvasRef.current!.getContext('2d')!, s);
      const tiny = s.type === 'pen' || s.type === 'marker' ? s.pts.length < 4 : Math.max(b.w, b.h) < 4;
      if (tiny) return;
      commit([...shapes, s]);
      setSelected(s.id);
    } else if (d?.kind === 'move' && !d.moved) {
      setPast((p) => p.slice(0, -1));
    } else if (d?.kind === 'handle') {
      setShapes((ss) => ss.map((s) => (isBox(s) ? (normBox(s) as Shape) : s)));
    }
  };

  const onDouble = (e: React.MouseEvent) => {
    const p = toImg(e);
    const hit = hitTest(canvasRef.current!.getContext('2d')!, shapes, p.x, p.y, 6 / scale);
    if (hit?.type === 'text') { setSelected(hit.id); setEditing(hit.id); }
  };

  // Update style of the selected shape when the toolbar changes
  const restyle = (patch: Partial<{ color: string; width: number; size: number; fill: boolean; boxed: boolean; strength: number }>) => {
    if (!selected) return;
    commit(shapes.map((s) => {
      if (s.id !== selected) return s;
      const n = { ...s } as Record<string, unknown>;
      if (patch.color !== undefined) n.color = patch.color;
      if (patch.width !== undefined) n.width = patch.width;
      if (patch.size !== undefined && (s.type === 'text' || s.type === 'step')) n.size = s.type === 'step' ? Math.max(14, patch.size * 0.75) : patch.size;
      if (patch.fill !== undefined && (s.type === 'rect' || s.type === 'ellipse')) n.fill = patch.fill;
      if (patch.boxed !== undefined && s.type === 'text') n.boxed = patch.boxed;
      if (patch.strength !== undefined && 'strength' in s) n.strength = patch.strength;
      return n as unknown as Shape;
    }));
  };

  const flatten = async (type: 'image/png' | 'image/jpeg' = 'image/png') => {
    const c = document.createElement('canvas');
    c.width = base!.width; c.height = base!.height;
    const ctx = c.getContext('2d')!;
    if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
    drawShapes(ctx, base!, c.width, c.height, shapes.filter((s) => s.type !== 'text' || s.text.trim()));
    const blob = await canvasToBlob(c, type, 0.92);
    if (item) { const thumb = await makeThumb(c, c.width, c.height); const next = { ...item, thumb }; setItem(next); db.putItem(next); }
    return blob;
  };

  const doCopy = async () => {
    try { await copyImage(await flatten()); toast('success', 'Copied to clipboard. Paste it into any chat, doc or ticket.'); }
    catch (e) { toast('error', `Copy failed: ${(e as Error).message}`); }
  };
  const doSave = async (type: 'image/png' | 'image/jpeg') => {
    const blob = await flatten(type);
    const name = `${item?.name ?? 'Cast screenshot'}.${type === 'image/png' ? 'png' : 'jpg'}`;
    if (!desktop) { downloadBlob(blob, name); return; }
    const p = await desktop.saveFile(await blob.arrayBuffer(), name, item?.folder, true);
    if (p) toast('success', <>Saved to <button className="font-mono text-xs underline" onClick={() => desktop!.showItemInFolder(p)}>{p}</button></>);
  };
  const doPin = async () => {
    const r = await pinImage(await flatten(), base!.width, base!.height, item?.name ?? 'Screenshot');
    if (r === 'desktop') { toast('info', 'Pinned on top of your desktop. Scroll to resize, Esc to close.'); return; }
    toast('info', r === 'window' ? 'Pinned in an always-on-top window.' : 'Pinned — drag it anywhere in Cast.');
  };
  const [linkProg, setLinkProg] = useState<number | null>(null);
  const doLink = async () => {
    if (linkProg !== null) return;
    setLinkProg(0);
    try {
      await announceShare(await createShareLink(await flatten(), setLinkProg, item?.name), toast);
    } catch (e) { toast('error', (e as Error).message); }
    finally { setLinkProg(null); }
  };

  // Keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (editing) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 'c') { e.preventDefault(); doCopy(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); doSave('image/png'); return; }
      if (mod || e.altKey) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); commit(shapes.filter((s) => s.id !== selected)); setSelected(null); return; }
      if (e.key === 'Escape') { setSelected(null); return; }
      const t = TOOLS.find((t) => t.key.toLowerCase() === e.key.toLowerCase());
      if (t) setTool(t.id);
      if (e.key >= '1' && e.key <= '8') setColor(ANNOTATION_COLORS[Number(e.key) - 1]);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  const editShape = shapes.find((s) => s.id === editing && s.type === 'text') as Extract<Shape, { type: 'text' }> | undefined;
  const selShape = shapes.find((s) => s.id === selected);
  const showFill = tool === 'rect' || tool === 'ellipse' || selShape?.type === 'rect' || selShape?.type === 'ellipse';
  const showText = tool === 'text' || tool === 'step' || selShape?.type === 'text' || selShape?.type === 'step';
  const showStrength = tool === 'pixelate' || tool === 'blur' || tool === 'spotlight' || (selShape && 'strength' in selShape);

  if (!base || !item) return <div className="flex h-full items-center justify-center text-teal-600">Loading screenshot…</div>;

  return (
    <div className="flex h-full flex-col">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-teal-100 bg-white px-3 py-2">
        <IconButton onClick={() => go({ name: 'home' })} title="Back to library"><ArrowLeft size={18} /></IconButton>
        <input
          value={item.name}
          onChange={(e) => setItem({ ...item, name: e.target.value })}
          onBlur={() => db.putItem(item)}
          className="w-56 rounded-lg px-2 py-1 text-sm font-semibold text-teal-900 hover:bg-teal-50 focus:bg-teal-50 focus:outline-none"
        />
        <span className="font-mono text-xs text-teal-600">{base.width} × {base.height}</span>
        <div className="mx-2 h-6 w-px bg-teal-100" />
        <IconButton onClick={undo} disabled={!past.length} title={`Undo (${modKey}+Z)`}><Undo2 size={18} /></IconButton>
        <IconButton onClick={redo} disabled={!future.length} title={`Redo (${modKey}+Shift+Z)`}><Redo2 size={18} /></IconButton>
        <IconButton onClick={() => { if (selected) { commit(shapes.filter((s) => s.id !== selected)); setSelected(null); } }} disabled={!selected} title="Delete selected (Del)"><Trash2 size={18} /></IconButton>
        <div className="mx-2 h-6 w-px bg-teal-100" />
        <IconButton onClick={() => setZoom(Math.max(0.1, scale / 1.25))} title="Zoom out"><Minus size={16} /></IconButton>
        <button className="w-14 rounded-lg py-1 text-center font-mono text-xs text-teal-700 hover:bg-teal-50" onClick={() => setZoom(zoom === null ? 1 : null)} title="Toggle fit / 100%">{Math.round(scale * 100)}%</button>
        <IconButton onClick={() => setZoom(Math.min(4, scale * 1.25))} title="Zoom in"><Plus size={16} /></IconButton>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={doPin} title="Pin an always-on-top reference"><Pin size={14} />Pin</Button>
          {linkEnabled && (
            <Button variant="outline" size="sm" onClick={doLink} disabled={linkProg !== null} title="Upload to your share destination and copy a link">
              {linkProg !== null ? <><Loader2 size={14} className="animate-spin" />{linkProg > 0 && linkProg < 1 ? `${Math.round(linkProg * 100)}%` : 'Generating…'}</> : <><Link2 size={14} />Link</>}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => doSave('image/jpeg')}><Download size={14} />JPG</Button>
          <Button variant="outline" size="sm" onClick={() => doSave('image/png')} title={`${modKey}+S`}><Download size={14} />PNG</Button>
          <Button variant="gold" size="sm" onClick={doCopy} title={`${modKey}+C`}><Copy size={14} />Copy</Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Tools */}
        <aside className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-teal-100 bg-white py-3">
          {TOOLS.map((t) => (
            <IconButton key={t.id} active={tool === t.id} onClick={() => setTool(t.id)} title={`${t.label} (${t.key})`}>{t.icon}</IconButton>
          ))}
        </aside>

        {/* Canvas */}
        <div ref={wrapRef} className="stage checker scroll-thin relative min-w-0 flex-1 overflow-auto">
          <div className="flex min-h-full min-w-full items-center justify-center p-8" style={{ width: base.width * scale + 64, height: base.height * scale + 64 }}>
            <div className="relative shadow-2xl" style={{ width: base.width * scale, height: base.height * scale }}>
              <canvas
                ref={canvasRef}
                style={{ width: base.width * scale, height: base.height * scale, cursor: tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair' }}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onDoubleClick={onDouble}
              />
              {editShape && (
                <TextEditor
                  shape={editShape}
                  scale={scale}
                  onChange={(text) => setShapes((ss) => ss.map((s) => (s.id === editShape.id ? { ...s, text } as Shape : s)))}
                  onDone={() => { setEditing(null); if (!editShape.text.trim()) { setShapes((ss) => ss.filter((s) => s.id !== editShape.id)); setSelected(null); } }}
                />
              )}
            </div>
          </div>
        </div>

        {/* Style panel */}
        <aside className="scroll-thin w-60 shrink-0 overflow-auto border-l border-teal-100 bg-white p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">Colour</h3>
          <div className="mt-2 grid grid-cols-4 gap-2">
            {ANNOTATION_COLORS.map((c, i) => (
              <button
                key={c}
                onClick={() => { setColor(c); restyle({ color: c }); }}
                title={`${c} (${i + 1})`}
                className={`h-9 rounded-lg ring-offset-2 transition-all ${color === c ? 'ring-2 ring-gold' : 'ring-1 ring-teal-100'}`}
                style={{ background: c }}
              />
            ))}
          </div>
          <label className="mt-2 flex items-center gap-2 text-xs text-teal-700">
            <input type="color" value={color} onChange={(e) => { setColor(e.target.value); restyle({ color: e.target.value }); }} className="h-7 w-10 cursor-pointer rounded border-0 bg-transparent" />
            Custom
          </label>

          <h3 className="mt-5 text-xs font-bold uppercase tracking-wider text-teal-700">Stroke</h3>
          <input type="range" min={2} max={24} step={1} value={width} onChange={(e) => { setWidth(Number(e.target.value)); restyle({ width: Number(e.target.value) }); }} className="mt-3 w-full" />
          <div className="mt-1 text-right font-mono text-xs text-teal-600">{width}px</div>

          {showText && (
            <>
              <h3 className="mt-4 text-xs font-bold uppercase tracking-wider text-teal-700">Text & badge size</h3>
              <input type="range" min={14} max={96} step={1} value={fontSize} onChange={(e) => { setFontSize(Number(e.target.value)); restyle({ size: Number(e.target.value) }); }} className="mt-3 w-full" />
              <div className="mt-1 text-right font-mono text-xs text-teal-600">{fontSize}px</div>
              <label className="mt-2 flex items-center gap-2 text-sm text-teal-900">
                <input type="checkbox" checked={boxed} onChange={(e) => { setBoxed(e.target.checked); restyle({ boxed: e.target.checked }); }} className="accent-[#004C52]" />
                Callout box behind text
              </label>
              {tool === 'step' && <p className="mt-2 text-xs text-teal-600">Next badge: <span className="font-bold text-brand">{nextStep()}</span>. Badges use Cast gold; recolour a selected badge from the palette.</p>}
            </>
          )}
          {showFill && (
            <label className="mt-4 flex items-center gap-2 text-sm text-teal-900">
              <input type="checkbox" checked={fill} onChange={(e) => { setFill(e.target.checked); restyle({ fill: e.target.checked }); }} className="accent-[#004C52]" />
              Highlight fill
            </label>
          )}
          {showStrength && (
            <>
              <h3 className="mt-4 text-xs font-bold uppercase tracking-wider text-teal-700">{tool === 'spotlight' ? 'Dim amount' : 'Redaction strength'}</h3>
              <input type="range" min={4} max={40} step={1} value={strength} onChange={(e) => { setStrength(Number(e.target.value)); restyle({ strength: Number(e.target.value) }); }} className="mt-3 w-full" />
            </>
          )}

          <div className="mt-6 rounded-xl bg-teal-50 p-3 text-xs leading-relaxed text-teal-700">
            <p className="font-semibold text-teal-900">Tips</p>
            <p className="mt-1">Hold <b>Shift</b> for squares and circles. Double-click text to edit. Keys <b>1–8</b> pick colours.</p>
            <p className="mt-1">Pixelate and blur rewrite the pixels in the exported file, so redacted details can't be recovered.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function TextEditor({ shape, scale, onChange, onDone }: { shape: Extract<Shape, { type: 'text' }>; scale: number; onChange: (t: string) => void; onDone: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const t = setTimeout(() => ref.current?.focus(), 30);
    return () => clearTimeout(t);
  }, []);
  const ctx = document.createElement('canvas').getContext('2d')!;
  const m = textMetrics(ctx, shape);
  return (
    <textarea
      ref={ref}
      value={shape.text}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onDone}
      onKeyDown={(e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); onDone(); } e.stopPropagation(); }}
      placeholder="Type…"
      className="absolute resize-none overflow-hidden rounded-md border-2 border-dashed border-gold bg-white/90 font-semibold text-teal-900 outline-none"
      style={{
        left: shape.x * scale, top: shape.y * scale,
        minWidth: 140, width: Math.max(140, (m.w + shape.size) * scale), height: Math.max(m.h, shape.size * 1.6) * scale + 8,
        fontSize: shape.size * scale, lineHeight: 1.25, padding: `${(shape.boxed ? shape.size * 0.5 : 0) * scale}px`,
      }}
    />
  );
}
