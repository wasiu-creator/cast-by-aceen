import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Crop, Film, Image as ImageIcon, Keyboard, Loader2, MousePointer2, Pause, Play, Plus, ScanSearch, SkipBack, Sparkles,
  Trash2, Webcam, ZoomIn, RotateCcw, Frame as FrameIcon,
} from 'lucide-react';
import { go } from '../App';
import { db } from '../lib/db';
import { BG_PRESETS, BRAND } from '../lib/brand';
import type { Aspect, Background, EditState, RecordingProject, ZoomSegment } from '../lib/types';
import { buildCursorTrack, buildKeyBadges, buildZoomTrack, segmentsFromPoints, segmentsFromTelemetry, zoomWindow } from '../lib/motion';
import { contentRect, outputSize, renderFrame, type Derived } from '../lib/render';
import { detectActivity } from '../lib/media';
import { ensureSegmenter } from '../lib/camfx';
import { clamp, fmtTime, safeCamOffset, uid } from '../lib/util';
import { RegionSelector } from './RegionSelector';
import { ExportPanel } from './ExportPanel';
import { Button, IconButton, Section, Segmented, Slider, Toggle, useToast } from './ui';

const ASPECTS: { value: Aspect; label: string }[] = [
  { value: 'auto', label: 'Auto' }, { value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }, { value: '1:1', label: '1:1' }, { value: '4:3', label: '4:3' },
];

const cssBg = (b: Background) =>
  b.kind === 'none' ? '#000' : b.kind === 'solid' ? b.colors[0] : b.kind === 'image' && b.image ? `center/cover url(${b.image})` : `linear-gradient(${b.angle}deg, ${b.colors.join(', ')})`;

export function Polish({ id }: { id: string }) {
  const [project, setProject] = useState<RecordingProject | null>(null);
  const [blobs, setBlobs] = useState<{ screen: Blob; cam: Blob | null } | null>(null);
  const [urls, setUrls] = useState<{ screen: string; cam: string | null } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [selSeg, setSelSeg] = useState<string | null>(null);
  const [multi, setMulti] = useState<string[]>([]);   // Shift/Ctrl-click picks several zooms
  const [addMode, setAddMode] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [detecting, setDetecting] = useState<number | null>(null);
  const [cropFrame, setCropFrame] = useState<HTMLCanvasElement | null>(null);
  const [bgImage, setBgImage] = useState<HTMLImageElement | null>(null);
  const [segState, setSegState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const lastCanvasBg = useRef<Background | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const camRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 800, h: 450 });
  const toast = useToast();

  // Load project + media
  useEffect(() => {
    let made: string[] = [];
    (async () => {
      const p = await db.getItem<RecordingProject>(id);
      const screen = await db.getBlob(`${id}:screen`);
      if (!p || !screen) { toast('error', 'Recording not found.'); go({ name: 'home' }); return; }
      const cam = p.hasWebcam ? (await db.getBlob(`${id}:webcam`)) ?? null : null;
      const su = URL.createObjectURL(screen);
      const cu = cam ? URL.createObjectURL(cam) : null;
      made = [su, ...(cu ? [cu] : [])];
      setBlobs({ screen, cam }); setUrls({ screen: su, cam: cu }); setProject(p);
      setTime(p.edits.trim[0]);
    })();
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, [id, toast]);

  // Warm up person segmentation when the project uses a presenter background
  useEffect(() => {
    if (!project?.edits.webcam.bgMode || project.edits.webcam.bgMode === 'original' || segState !== 'idle') return;
    setSegState('loading');
    ensureSegmenter().then((m) => { setSegState(m ? 'ready' : 'failed'); drawRef.current(); });
  }, [project?.edits.webcam.bgMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist edits
  useEffect(() => {
    if (!project) return;
    const t = setTimeout(() => db.putItem(project), 500);
    return () => clearTimeout(t);
  }, [project]);

  const edits = project?.edits;
  const setEdits = (fn: (e: EditState) => EditState) => setProject((p) => (p ? { ...p, edits: fn(p.edits) } : p));
  const patch = <K extends keyof EditState>(k: K, v: Partial<EditState[K]>) => setEdits((e) => ({ ...e, [k]: { ...(e[k] as object), ...v } }));

  // Background image element
  useEffect(() => {
    if (edits?.background.kind !== 'image' || !edits.background.image) { setBgImage(null); return; }
    const img = new Image();
    img.onload = () => setBgImage(img);
    img.src = edits.background.image;
  }, [edits?.background.kind, edits?.background.image]);

  // Derived motion tracks
  const cursorTrack = useMemo(() => (project ? buildCursorTrack(project.telemetry, project.duration, project.edits.cursor.smoothing) : null), [project?.telemetry, project?.duration, project?.edits.cursor.smoothing]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoomTrack = useMemo(() => (project ? buildZoomTrack(project.edits, project.duration, cursorTrack) : null), [project?.edits.zoom, project?.edits.crop, project?.duration, cursorTrack]); // eslint-disable-line react-hooks/exhaustive-deps
  const derived: Derived | null = useMemo(() => project ? {
    zoom: zoomTrack,
    cursor: cursorTrack,
    clicks: project.telemetry.filter((e) => e.type === 'down').map((e) => ({ t: e.t, x: (e as { x: number }).x, y: (e as { y: number }).y })),
    keys: buildKeyBadges(project.telemetry, project.edits.keys.mode),
    bgImage,
  } : null, [project?.telemetry, project?.edits.keys.mode, zoomTrack, cursorTrack, bgImage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stage size
  useEffect(() => {
    if (!stageRef.current) return;
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [project !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const out = project ? outputSize(project.edits, project.width, project.height, 1080) : { w: 1920, h: 1080 };
  const fitS = Math.min((stage.w - 48) / out.w, (stage.h - 48) / out.h);
  const cssW = Math.max(100, out.w * fitS), cssH = Math.max(56, out.h * fitS);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pw = Math.round(cssW * dpr), ph = Math.round(cssH * dpr);

  // Draw
  const draw = () => {
    const v = videoRef.current, c = canvasRef.current;
    if (!v || !c || !project || !derived || v.readyState < 2) return;
    if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
    const cam = camRef.current;
    renderFrame(c.getContext('2d')!, pw, ph, project.edits, derived, {
      screen: v, srcW: v.videoWidth, srcH: v.videoHeight,
      cam: cam && cam.readyState >= 2 ? { img: cam, w: cam.videoWidth, h: cam.videoHeight, key: cam.currentTime } : null,
    }, v.currentTime);
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => { draw(); });

  // Playback loop
  useEffect(() => {
    if (!playing || !project) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current!;
      const cam = camRef.current;
      if (v.currentTime >= project.edits.trim[1] || v.ended) {
        v.pause(); cam?.pause(); setPlaying(false);
        v.currentTime = project.edits.trim[0];
      }
      if (cam && cam.readyState >= 1) {
        const want = v.currentTime - safeCamOffset(project.webcamOffset);
        if (Math.abs(cam.currentTime - want) > 0.15 && want >= 0) cam.currentTime = want;
      }
      setTime(v.currentTime);
      drawRef.current();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, project?.edits.trim[0], project?.edits.trim[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  const seek = (t: number) => {
    if (!project) return;
    const v = videoRef.current!;
    t = clamp(t, 0, project.duration);
    v.currentTime = t;
    if (camRef.current) camRef.current.currentTime = Math.max(0, t - safeCamOffset(project.webcamOffset));
    setTime(t);
  };

  const togglePlay = async () => {
    const v = videoRef.current!;
    if (!project) return;
    if (playing) { v.pause(); camRef.current?.pause(); setPlaying(false); return; }
    if (v.currentTime < project.edits.trim[0] || v.currentTime >= project.edits.trim[1] - 0.05) seek(project.edits.trim[0]);
    await v.play();
    camRef.current?.play().catch(() => {});
    setPlaying(true);
  };

  // Keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || exportOpen) return;
      if (e.key === ' ') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'ArrowLeft') seek(time - (e.shiftKey ? 1 : 1 / 30));
      else if (e.key === 'ArrowRight') seek(time + (e.shiftKey ? 1 : 1 / 30));
      else if (e.key.toLowerCase() === 'z' && !e.ctrlKey && !e.metaKey) addZoomAt(null);
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selIds.length) { e.preventDefault(); removeSegs(selIds); }
      else if (e.key === 'Escape' && selIds.length) selectSeg(null);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  // Canvas point → normalized source point
  const toSource = (cx: number, cy: number) => {
    if (!project || !zoomTrack) return null;
    const cr = contentRect(project.edits, cssW, cssH, project.width, project.height);
    const view = zoomWindow(zoomTrack, project.edits.crop, time);
    const u = (cx - cr.x) / cr.w, v = (cy - cr.y) / cr.h;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    return { x: view.x + u * view.w, y: view.y + v * view.h };
  };

  function addZoomAt(p: { x: number; y: number } | null) {
    if (!project) return;
    const c = project.edits.crop;
    const focus = p ?? { x: c.x + c.w / 2, y: c.y + c.h / 2 };
    const seg: ZoomSegment = { id: uid(), start: Math.max(0, time - 0.3), end: Math.min(project.duration, time + 2.5), x: focus.x, y: focus.y, scale: null, enabled: true, source: 'manual' };
    setEdits((e) => ({ ...e, zoom: { ...e.zoom, auto: true, segments: [...e.zoom.segments, seg].sort((a, b) => a.start - b.start) } }));
    setSelSeg(seg.id);
  }
  const updateSeg = (sid: string, v: Partial<ZoomSegment>) => setEdits((e) => ({ ...e, zoom: { ...e.zoom, segments: e.zoom.segments.map((s) => (s.id === sid ? { ...s, ...v } : s)) } }));
  const removeSegs = (ids: string[]) => { setEdits((e) => ({ ...e, zoom: { ...e.zoom, segments: e.zoom.segments.filter((s) => !ids.includes(s.id)) } })); setSelSeg(null); setMulti([]); };
  const removeSeg = (sid: string) => removeSegs([sid]);
  const selIds = multi.length ? multi : selSeg ? [selSeg] : [];
  /** `add` (Shift / Ctrl held) adds or removes one zoom from the selection. */
  const selectSeg = (sid: string | null, add = false) => {
    if (!sid) { setSelSeg(null); setMulti([]); return; }
    if (!add) { setSelSeg(sid); setMulti([]); return; }
    const base = multi.length ? multi : selSeg ? [selSeg] : [];
    const next = base.includes(sid) ? base.filter((x) => x !== sid) : [...base, sid];
    setMulti(next.length > 1 ? next : []);
    setSelSeg(next.length === 1 ? next[0] : null);
  };
  const resetDetected = () => {
    const n = edits?.zoom.segments.filter((s) => s.source === 'detected').length ?? 0;
    setEdits((e) => ({ ...e, zoom: { ...e.zoom, segments: e.zoom.segments.filter((s) => s.source !== 'detected') } }));
    selectSeg(null);
    toast('info', `Removed ${n} zoom${n === 1 ? '' : 's'} added by Smart detect.`);
  };

  // Webcam drag on the preview
  const camDrag = useRef<{ dx: number; dy: number } | null>(null);
  const onStageDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!project) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const w = project.edits.webcam;
    if (w.show && project.hasWebcam) {
      const size = w.size * Math.min(cssW, cssH);
      const cx = clamp(w.x * cssW, size / 2, cssW - size / 2), cy = clamp(w.y * cssH, size / 2, cssH - size / 2);
      if (Math.abs(x - cx) < size / 2 && Math.abs(y - cy) < size / 2) {
        e.currentTarget.setPointerCapture(e.pointerId);
        camDrag.current = { dx: x - cx, dy: y - cy };
        return;
      }
    }
    if (addMode || selSeg) {
      const p = toSource(x, y);
      if (!p) return;
      if (selSeg && !addMode) updateSeg(selSeg, { x: p.x, y: p.y });
      else { addZoomAt(p); setAddMode(false); }
    }
  };
  const onStageMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!camDrag.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    patch('webcam', { x: clamp((e.clientX - r.left - camDrag.current.dx) / cssW, 0, 1), y: clamp((e.clientY - r.top - camDrag.current.dy) / cssH, 0, 1) });
  };
  const onStageWheel = (e: React.WheelEvent) => {
    if (!project?.edits.webcam.show || !project.hasWebcam || !e.altKey) return;
    patch('webcam', { size: clamp(project.edits.webcam.size - e.deltaY * 0.0005, 0.1, 0.45) });
  };

  const runDetect = async () => {
    if (!project || !blobs) return;
    setDetecting(0);
    try {
      const pts = await detectActivity(blobs.screen, project.edits.crop, (p) => setDetecting(p));
      const segs = segmentsFromPoints(pts.map((p) => ({ ...p, source: 'detected' as const })), project.edits.zoom.smoothness, project.duration);
      setEdits((e) => ({ ...e, zoom: { ...e.zoom, auto: true, segments: [...e.zoom.segments.filter((s) => s.source !== 'detected'), ...segs].sort((a, b) => a.start - b.start) } }));
      toast(segs.length ? 'success' : 'info', segs.length ? `Found ${segs.length} moments of on-screen activity.` : 'No localized activity found — add zoom points manually.');
    } catch (e) { toast('error', (e as Error).message); }
    setDetecting(null);
  };

  const regenerate = () => {
    if (!project) return;
    const segs = segmentsFromTelemetry(project.telemetry, project.edits.zoom.smoothness, project.duration);
    setEdits((e) => ({ ...e, zoom: { ...e.zoom, segments: [...e.zoom.segments.filter((s) => s.source === 'manual' || s.source === 'detected'), ...segs].sort((a, b) => a.start - b.start) } }));
    toast('success', `${segs.length} zoom points from clicks.`);
  };

  const openCrop = () => {
    const v = videoRef.current!;
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    setCropFrame(c);
  };

  if (!project || !edits || !urls || !blobs || !derived) {
    return <div className="flex h-full items-center justify-center gap-2 text-teal-600"><Loader2 className="animate-spin" size={18} />Loading recording…</div>;
  }

  const dur = project.duration;
  const pct = (t: number) => `${(clamp(t, 0, dur) / dur) * 100}%`;
  const seg = edits.zoom.segments.find((s) => s.id === selSeg) ?? null;
  const hasTele = project.telemetry.length > 0;

  return (
    <div className="flex h-full flex-col">
      {/* Top bar */}
      <div className="flex items-center gap-2 border-b border-teal-100 bg-white px-3 py-2">
        <IconButton onClick={() => go({ name: 'home' })} title="Back to library"><ArrowLeft size={18} /></IconButton>
        <input value={project.name} onChange={(e) => setProject({ ...project, name: e.target.value })} className="w-64 rounded-lg px-2 py-1 text-sm font-semibold text-teal-900 hover:bg-teal-50 focus:bg-teal-50 focus:outline-none" />
        <span className="font-mono text-xs text-teal-600">{project.width}×{project.height} · {fmtTime(dur)} · {project.hasAudio ? 'audio' : 'no audio'}{project.hasWebcam ? ' · webcam' : ''}</span>
        <span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${hasTele ? 'bg-teal-100 text-brand' : 'bg-gold-100 text-teal-800'}`}>{hasTele ? `${project.telemetry.filter((e) => e.type === 'down').length} clicks logged` : 'No telemetry'}</span>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="gold" onClick={() => { if (playing) togglePlay(); setExportOpen(true); }}><Film size={16} />Export</Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Stage + timeline */}
        <div className="stage flex min-w-0 flex-1 flex-col bg-teal-900">
          <div ref={stageRef} className="relative min-h-0 flex-1">
            <div className="absolute inset-0 flex items-center justify-center">
              <canvas
                ref={canvasRef}
                style={{ width: cssW, height: cssH, cursor: addMode || selSeg ? 'crosshair' : 'default' }}
                className="rounded-md shadow-2xl"
                onPointerDown={onStageDown}
                onPointerMove={onStageMove}
                onPointerUp={() => { camDrag.current = null; }}
                onWheel={onStageWheel}
              />
            </div>
            {(addMode || seg) && (
              <div className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-teal-950/85 px-3 py-1.5 text-xs font-semibold text-gold shadow-lg">
                {addMode ? 'Click the preview where the zoom should focus' : 'Click the preview to move this zoom’s focus point'}
              </div>
            )}
          </div>
          <video ref={videoRef} src={urls.screen} className="hidden" preload="auto" playsInline onLoadedData={() => { seek(edits.trim[0]); }} onSeeked={() => drawRef.current()} />
          {urls.cam && <video ref={camRef} src={urls.cam} className="hidden" preload="auto" muted playsInline onSeeked={() => drawRef.current()} onLoadedData={() => drawRef.current()} />}

          {/* Transport */}
          <div className="flex items-center gap-2 px-4 pt-2 text-white">
            <IconButton dark onClick={() => seek(edits.trim[0])} title="Back to start"><SkipBack size={16} /></IconButton>
            <button onClick={togglePlay} className="flex h-10 w-10 items-center justify-center rounded-full bg-gold text-teal-900 shadow hover:bg-gold-600" aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}</button>
            <span className="font-mono text-sm text-teal-100">{fmtTime(time, true)} <span className="text-teal-400">/ {fmtTime(dur, true)}</span></span>
            <div className="ml-auto flex items-center gap-2">
              <Button variant={addMode ? 'gold' : 'dark'} size="sm" onClick={() => { setAddMode(!addMode); selectSeg(null); }} title="Add a zoom at the playhead (Z)"><Plus size={14} />Zoom point</Button>
              <span className="text-xs text-teal-300">Trim: {fmtTime(edits.trim[0], true)} – {fmtTime(edits.trim[1], true)}</span>
            </div>
          </div>
          <Timeline
            duration={dur}
            time={time}
            edits={edits}
            telemetry={project.telemetry}
            selIds={selIds}
            onSeek={seek}
            onTrim={(t) => setEdits((e) => ({ ...e, trim: t }))}
            onSelectSeg={selectSeg}
            onUpdateSeg={updateSeg}
            pct={pct}
          />
        </div>

        {/* Inspector */}
        <aside className="scroll-thin w-80 shrink-0 overflow-auto border-l border-teal-100 bg-white">
          {selIds.length > 1 && (
            <Section title={`${selIds.length} zooms selected`} icon={<ZoomIn size={14} />}>
              <p className="text-xs text-teal-600">Shift-click zooms in the list or the timeline to add or remove them. Press Delete to remove them all.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="danger" onClick={() => removeSegs(selIds)}><Trash2 size={13} />Delete {selIds.length}</Button>
                <Button size="sm" variant="outline" onClick={() => selIds.forEach((sid) => updateSeg(sid, { enabled: false }))}>Turn off</Button>
                <Button size="sm" variant="outline" onClick={() => selIds.forEach((sid) => updateSeg(sid, { enabled: true }))}>Turn on</Button>
                <Button size="sm" variant="ghost" onClick={() => selectSeg(null)}>Clear</Button>
              </div>
            </Section>
          )}
          {seg && (
            <Section title="Selected zoom" icon={<ZoomIn size={14} />} right={<button onClick={() => removeSeg(seg.id)} className="rounded p-1 text-teal-500 hover:bg-red-50 hover:text-rec" aria-label="Delete zoom"><Trash2 size={14} /></button>}>
              <p className="text-xs text-teal-600">{seg.source === 'click' ? 'From a click' : seg.source === 'detected' ? 'Detected activity' : seg.source === 'mark' ? 'Marked with hotkey' : 'Added by you'} · {fmtTime(seg.start, true)} → {fmtTime(seg.end, true)}</p>
              <Toggle checked={seg.enabled} onChange={(v) => updateSeg(seg.id, { enabled: v })} label="Enabled" />
              <Slider label="Zoom" min={1.2} max={2.0} step={0.05} value={seg.scale ?? edits.zoom.scale} onChange={(v) => updateSeg(seg.id, { scale: v })} format={(v) => `${v.toFixed(2)}×`} />
              <Slider label="Length" min={0.6} max={10} step={0.1} value={seg.end - seg.start} onChange={(v) => updateSeg(seg.id, { end: Math.min(dur, seg.start + v) })} format={(v) => `${v.toFixed(1)}s`} />
              <div className="mt-1 flex gap-2">
                <Button size="sm" variant="outline" onClick={() => seek(seg.start + 0.4)}>Jump to</Button>
                <Button size="sm" variant="ghost" onClick={() => updateSeg(seg.id, { scale: null })}><RotateCcw size={12} />Use default</Button>
              </div>
            </Section>
          )}

          <Section title="Auto-zoom" icon={<Sparkles size={14} />} right={<Toggle checked={edits.zoom.auto} onChange={(v) => patch('zoom', { auto: v })} label="" />}>
            <Slider label="Zoom scale" min={1.2} max={2.0} step={0.05} value={edits.zoom.scale} onChange={(v) => patch('zoom', { scale: v })} format={(v) => `${v.toFixed(2)}×`} />
            <Slider label="Smoothness" min={0} max={1} value={edits.zoom.smoothness} onChange={(v) => patch('zoom', { smoothness: v })} format={(v) => (v < 0.33 ? 'Snappy' : v < 0.66 ? 'Balanced' : 'Cinematic')} />
            <Toggle checked={edits.zoom.followCursor} onChange={(v) => patch('zoom', { followCursor: v })} label="Follow cursor while zoomed" disabled={!hasTele} />
            <div className="mt-2 flex flex-wrap gap-2">
              {hasTele && <Button size="sm" variant="outline" onClick={regenerate}><MousePointer2 size={13} />From clicks</Button>}
              <Button size="sm" variant="outline" onClick={runDetect} disabled={detecting !== null}>
                {detecting !== null ? <><Loader2 size={13} className="animate-spin" />{Math.round(detecting * 100)}%</> : <><ScanSearch size={13} />Smart detect</>}
              </Button>
              <Button size="sm" variant="outline" onClick={resetDetected} disabled={detecting !== null || !edits.zoom.segments.some((s) => s.source === 'detected')}
                title="Reset: remove every zoom Smart detect added" aria-label="Reset Smart detect zooms"><RotateCcw size={13} /></Button>
            </div>
            <div className="mt-3 max-h-40 space-y-1 overflow-auto scroll-thin">
              {edits.zoom.segments.length > 1 && <p className="pb-1 text-[11px] text-teal-500">Shift-click to select several, then press Delete.</p>}
              {edits.zoom.segments.length === 0 && <p className="text-xs text-teal-600">No zoom points yet. Press <b>Z</b> or use “Zoom point”, then click the preview.</p>}
              {edits.zoom.segments.map((s, i) => (
                <button key={s.id} onClick={(e) => { const add = e.shiftKey || e.ctrlKey || e.metaKey; selectSeg(s.id, add); if (!add) seek(s.start + 0.4); }} aria-pressed={selIds.includes(s.id)} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs select-none ${selIds.includes(s.id) ? 'bg-teal-100 ring-1 ring-brand' : 'hover:bg-teal-50'} ${s.enabled ? '' : 'opacity-50'}`}>
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gold text-[10px] font-bold text-teal-900">{i + 1}</span>
                  <span className="font-mono text-teal-800">{fmtTime(s.start, true)}</span>
                  <span className="text-teal-500">{s.source}</span>
                  <span className="ml-auto font-mono text-teal-600">{(s.scale ?? edits.zoom.scale).toFixed(1)}×</span>
                </button>
              ))}
            </div>
          </Section>

          <Section title="Background" icon={<ImageIcon size={14} />}>
            <Segmented className="mb-3 w-full" value={edits.background.kind === 'none' ? 'full' : 'canvas'} onChange={(v) => setEdits((e) => {
              if (v === 'full') { lastCanvasBg.current = e.background; return { ...e, background: { ...e.background, kind: 'none' } }; }
              const back = lastCanvasBg.current && lastCanvasBg.current.kind !== 'none' ? lastCanvasBg.current : structuredClone(BG_PRESETS[0].bg);
              return { ...e, background: back };
            })} options={[{ value: 'canvas', label: 'Styled canvas' }, { value: 'full', label: 'Full frame' }]} />
            {edits.background.kind === 'none' ? (
              <p className="text-xs leading-relaxed text-teal-600">No background, padding or frame: the recording fills the whole video at its own aspect ratio. Zoom, cursor, webcam and keystrokes still apply.</p>
            ) : <>
            <div className="grid grid-cols-6 gap-1.5">
              {BG_PRESETS.map((p) => (
                <button key={p.name} title={p.name} onClick={() => setEdits((e) => ({ ...e, background: structuredClone(p.bg) }))}
                  className={`aspect-square rounded-lg ring-offset-1 ${JSON.stringify(p.bg.colors) === JSON.stringify(edits.background.colors) && edits.background.kind === p.bg.kind ? 'ring-2 ring-gold' : 'ring-1 ring-teal-100'}`}
                  style={{ background: cssBg(p.bg) }} />
              ))}
            </div>
            <div className="mt-3 flex items-center gap-2 text-xs text-teal-700">
              <input type="color" value={edits.background.colors[0]} onChange={(e) => setEdits((x) => ({ ...x, background: { ...x.background, kind: x.background.kind === 'image' ? 'solid' : x.background.kind, colors: [e.target.value, ...x.background.colors.slice(1)] } }))} className="h-7 w-9 cursor-pointer rounded" title="First colour" />
              {edits.background.kind === 'gradient' && (
                <input type="color" value={edits.background.colors[edits.background.colors.length - 1]} onChange={(e) => setEdits((x) => ({ ...x, background: { ...x.background, colors: [...x.background.colors.slice(0, -1), e.target.value] } }))} className="h-7 w-9 cursor-pointer rounded" title="Last colour" />
              )}
              <label className="ml-auto cursor-pointer font-semibold text-brand hover:underline">
                Image…
                <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0]; if (!f) return;
                  const fr = new FileReader();
                  fr.onload = () => setEdits((x) => ({ ...x, background: { ...x.background, kind: 'image', image: String(fr.result), blur: 0 } }));
                  fr.readAsDataURL(f);
                }} />
              </label>
            </div>
            {edits.background.kind === 'gradient' && <Slider label="Angle" min={0} max={360} step={5} value={edits.background.angle} onChange={(v) => patch('background', { angle: v })} format={(v) => `${v}°`} />}
            {edits.background.kind === 'image' && <Slider label="Blur" min={0} max={40} step={1} value={edits.background.blur ?? 0} onChange={(v) => patch('background', { blur: v })} />}
            {edits.background.kind !== 'image' && <Toggle checked={edits.background.glow} onChange={(v) => patch('background', { glow: v })} label="Brand glow" />}
            </>}
          </Section>

          <Section title="Frame" icon={<FrameIcon size={14} />}>
            {edits.background.kind !== 'none' && <>
            <Segmented className="mb-2 w-full" value={edits.aspect} onChange={(v) => setEdits((e) => ({ ...e, aspect: v }))} options={ASPECTS} />
            <Slider label="Padding" min={0} max={0.25} step={0.005} value={edits.frame.padding} onChange={(v) => patch('frame', { padding: v })} format={(v) => `${Math.round(v * 100)}%`} />
            <Slider label="Corner radius" min={0} max={60} step={1} value={edits.frame.radius} onChange={(v) => patch('frame', { radius: v })} />
            <Slider label="Shadow" min={0} max={1} value={edits.frame.shadow} onChange={(v) => patch('frame', { shadow: v })} format={(v) => `${Math.round(v * 100)}%`} />
            <Toggle checked={edits.frame.border} onChange={(v) => patch('frame', { border: v })} label="Glass edge" />
            </>}
            <Button size="sm" variant="outline" className="mt-1" onClick={openCrop}><Crop size={13} />Crop recording</Button>
          </Section>

          <Section title="Cursor" icon={<MousePointer2 size={14} />} right={<Toggle checked={edits.cursor.show} onChange={(v) => patch('cursor', { show: v })} label="" disabled={!hasTele} />}>
            {!hasTele ? (
              <p className="text-xs leading-relaxed text-teal-600">Cursor polish needs pointer telemetry from the desktop helper. Your recording keeps the system cursor as captured.</p>
            ) : (
              <>
                <Slider label="Smoothing" min={0} max={1} value={edits.cursor.smoothing} onChange={(v) => patch('cursor', { smoothing: v })} format={(v) => `${Math.round(v * 100)}%`} />
                <Slider label="Size" min={0.6} max={2.5} step={0.05} value={edits.cursor.scale} onChange={(v) => patch('cursor', { scale: v })} format={(v) => `${v.toFixed(2)}×`} />
                <Toggle checked={edits.cursor.halo} onChange={(v) => patch('cursor', { halo: v })} label="Highlight halo" />
                <Toggle checked={edits.cursor.ripple} onChange={(v) => patch('cursor', { ripple: v })} label="Click ripples" />
                <Toggle checked={edits.cursor.customPointer} onChange={(v) => patch('cursor', { customPointer: v })} label="Draw Cast pointer" hint={project.cursorCaptured ? 'The system cursor is also in the video.' : 'System cursor was hidden during capture.'} />
                <div className="mt-2 flex items-center gap-2">
                  {[BRAND.gold, BRAND.red, BRAND.teal, '#FFFFFF', '#2563EB'].map((c) => (
                    <button key={c} onClick={() => patch('cursor', { color: c })} className={`h-6 w-6 rounded-full ring-offset-2 ${edits.cursor.color === c ? 'ring-2 ring-gold' : 'ring-1 ring-teal-100'}`} style={{ background: c }} aria-label={c} />
                  ))}
                </div>
              </>
            )}
          </Section>

          <Section title="Webcam" icon={<Webcam size={14} />} right={<Toggle checked={edits.webcam.show} onChange={(v) => patch('webcam', { show: v })} label="" disabled={!project.hasWebcam} />}>
            {!project.hasWebcam ? <p className="text-xs text-teal-600">No webcam in this recording.</p> : (
              <>
                <Segmented className="mb-2 w-full" value={edits.webcam.shape} onChange={(v) => patch('webcam', { shape: v })} options={[{ value: 'circle', label: 'Circle' }, { value: 'squircle', label: 'Squircle' }, { value: 'rounded', label: 'Rounded' }]} />
                <Slider label="Size" min={0.1} max={0.45} value={edits.webcam.size} onChange={(v) => patch('webcam', { size: v })} format={(v) => `${Math.round(v * 100)}%`} />
                <Toggle checked={edits.webcam.mirror} onChange={(v) => patch('webcam', { mirror: v })} label="Mirror" />
                <Toggle checked={edits.webcam.border} onChange={(v) => patch('webcam', { border: v })} label="Ring" />
                {edits.webcam.border && (
                  <div className="mb-2 flex items-center gap-2">
                    {[BRAND.gold, BRAND.teal, '#FFFFFF', BRAND.red, '#111827'].map((c) => (
                      <button key={c} onClick={() => patch('webcam', { ringColor: c })} className={`h-6 w-6 rounded-full ring-offset-2 ${(edits.webcam.ringColor ?? BRAND.gold) === c ? 'ring-2 ring-gold' : 'ring-1 ring-teal-100'}`} style={{ background: c }} aria-label={`Ring ${c}`} />
                    ))}
                  </div>
                )}
                <h4 className="mt-3 text-xs font-semibold text-teal-800">Presenter background</h4>
                <Segmented className="mt-1.5 w-full" value={edits.webcam.bgMode ?? 'original'} onChange={(v) => {
                  patch('webcam', { bgMode: v, ...(v === 'replace' && !edits.webcam.bg ? { bg: structuredClone(BG_PRESETS[0].bg) } : {}) });
                  if (v !== 'original' && segState !== 'ready') {
                    setSegState('loading');
                    ensureSegmenter().then((m) => { setSegState(m ? 'ready' : 'failed'); drawRef.current(); });
                  }
                }} options={[{ value: 'original', label: 'Original' }, { value: 'blur', label: 'Blur' }, { value: 'replace', label: 'Replace' }]} />
                {segState === 'loading' && <p className="mt-1.5 flex items-center gap-1.5 text-xs text-teal-600"><Loader2 size={12} className="animate-spin" />Loading background removal…</p>}
                {segState === 'failed' && <p className="mt-1.5 text-xs text-rec">Background removal isn't available on this device.</p>}
                {edits.webcam.bgMode === 'blur' && <Slider label="Blur" min={0} max={1} value={edits.webcam.bgBlur ?? 0.6} onChange={(v) => patch('webcam', { bgBlur: v })} format={(v) => `${Math.round(v * 100)}%`} />}
                {edits.webcam.bgMode === 'replace' && (
                  <>
                    <div className="mt-2 grid grid-cols-6 gap-1.5">
                      {BG_PRESETS.map((p) => (
                        <button key={p.name} title={p.name} onClick={() => patch('webcam', { bg: structuredClone(p.bg) })}
                          className={`aspect-square rounded-full ring-offset-1 ${edits.webcam.bg && edits.webcam.bg.kind === p.bg.kind && JSON.stringify(p.bg.colors) === JSON.stringify(edits.webcam.bg.colors) ? 'ring-2 ring-gold' : 'ring-1 ring-teal-100'}`}
                          style={{ background: cssBg(p.bg) }} />
                      ))}
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-xs text-teal-700">
                      <input type="color" value={edits.webcam.bg?.colors[0] ?? BRAND.teal} onChange={(e) => patch('webcam', { bg: { kind: 'solid', colors: [e.target.value], angle: 0, glow: false } })} className="h-7 w-9 cursor-pointer rounded" title="Custom colour" />
                      <label className="ml-auto cursor-pointer font-semibold text-brand hover:underline">
                        Image…
                        <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                          const f = e.target.files?.[0]; if (!f) return;
                          const fr = new FileReader();
                          fr.onload = () => patch('webcam', { bg: { kind: 'image', colors: ['#000'], angle: 0, glow: false, image: String(fr.result) } });
                          fr.readAsDataURL(f);
                        }} />
                      </label>
                    </div>
                  </>
                )}
                <p className="mt-1 text-xs text-teal-600">Drag the bubble on the preview. Alt + scroll resizes it.</p>
              </>
            )}
          </Section>

          <Section title="Keystrokes" icon={<Keyboard size={14} />} right={<Toggle checked={edits.keys.show} onChange={(v) => patch('keys', { show: v })} label="" disabled={!project.telemetry.some((e) => e.type === 'key')} />}>
            {!project.telemetry.some((e) => e.type === 'key') ? <p className="text-xs text-teal-600">No keys were logged. The desktop helper records shortcuts during capture.</p> : (
              <>
                <Segmented className="w-full" value={edits.keys.mode} onChange={(v) => patch('keys', { mode: v })} options={[{ value: 'shortcuts', label: 'Shortcuts only' }, { value: 'all', label: 'All keys' }]} />
                <Segmented className="mt-2 w-full" value={edits.keys.position} onChange={(v) => patch('keys', { position: v })} options={[{ value: 'bottom', label: 'Bottom' }, { value: 'top', label: 'Top' }]} />
              </>
            )}
          </Section>
        </aside>
      </div>

      <ExportPanel open={exportOpen} onClose={() => setExportOpen(false)} project={project} screen={blobs.screen} cam={blobs.cam} derived={derived} />
      {cropFrame && (
        <RegionSelector image={cropFrame} instant={false} title="Crop the recording" onDone={(r) => {
          if (r && r.w > 8) setEdits((e) => ({ ...e, crop: { x: r.x / cropFrame.width, y: r.y / cropFrame.height, w: r.w / cropFrame.width, h: r.h / cropFrame.height } }));
          setCropFrame(null);
        }} extra={<button className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold hover:bg-white/20" onClick={() => { setEdits((e) => ({ ...e, crop: { x: 0, y: 0, w: 1, h: 1 } })); setCropFrame(null); }}>Reset crop</button>} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- timeline
function Timeline({ duration, time, edits, telemetry, selIds, onSeek, onTrim, onSelectSeg, onUpdateSeg, pct }: {
  duration: number; time: number; edits: EditState; telemetry: RecordingProject['telemetry']; selIds: string[];
  onSeek: (t: number) => void; onTrim: (t: [number, number]) => void; onSelectSeg: (id: string | null, add?: boolean) => void;
  onUpdateSeg: (id: string, v: Partial<ZoomSegment>) => void; pct: (t: number) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: 'seek' | 'trim0' | 'trim1' | 'seg' | 'seg0' | 'seg1'; id?: string; off?: number; len?: number } | null>(null);
  const tAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return clamp(((clientX - r.left) / r.width) * duration, 0, duration);
  };
  const begin = (e: React.PointerEvent, d: NonNullable<typeof drag.current>) => {
    e.stopPropagation();
    ref.current!.setPointerCapture(e.pointerId);
    drag.current = d;
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const t = tAt(e.clientX);
    if (d.kind === 'seek') onSeek(t);
    else if (d.kind === 'trim0') { onTrim([Math.min(t, edits.trim[1] - 0.5), edits.trim[1]]); onSeek(Math.min(t, edits.trim[1] - 0.5)); }
    else if (d.kind === 'trim1') { onTrim([edits.trim[0], Math.max(t, edits.trim[0] + 0.5)]); onSeek(Math.max(t, edits.trim[0] + 0.5)); }
    else if (d.id) {
      const s = edits.zoom.segments.find((x) => x.id === d.id);
      if (!s) return;
      if (d.kind === 'seg') { const start = clamp(t - (d.off ?? 0), 0, duration - (d.len ?? 1)); onUpdateSeg(d.id, { start, end: start + (d.len ?? 1) }); }
      else if (d.kind === 'seg0') onUpdateSeg(d.id, { start: Math.min(t, s.end - 0.4) });
      else onUpdateSeg(d.id, { end: Math.max(t, s.start + 0.4) });
    }
  };
  const clicks = telemetry.filter((e) => e.type === 'down');
  const keys = telemetry.filter((e) => e.type === 'key');
  const ticks = Math.min(20, Math.ceil(duration));
  return (
    <div className="select-none px-4 pb-4 pt-2">
      <div
        ref={ref}
        className="relative h-[92px] cursor-pointer rounded-xl bg-teal-950/70 ring-1 ring-white/5"
        onPointerDown={(e) => { begin(e, { kind: 'seek' }); onSeek(tAt(e.clientX)); onSelectSeg(null); }}
        onPointerMove={move}
        onPointerUp={() => { drag.current = null; }}
      >
        {/* time ruler */}
        {Array.from({ length: ticks + 1 }, (_, i) => (
          <span key={i} className="absolute top-1 text-[9px] text-teal-400" style={{ left: pct((i / ticks) * duration), transform: 'translateX(-50%)' }}>{i % 2 === 0 ? fmtTime((i / ticks) * duration) : '·'}</span>
        ))}
        {/* zoom lane */}
        <div className="absolute inset-x-0 top-5 h-6">
          {edits.zoom.segments.map((s) => (
            <div
              key={s.id}
              className={`absolute top-0 flex h-6 items-center justify-center rounded-md text-[10px] font-bold ${s.enabled && edits.zoom.auto ? 'bg-gold text-teal-900' : 'bg-teal-600 text-teal-200'} ${selIds.includes(s.id) ? 'ring-2 ring-white' : ''}`}
              style={{ left: pct(s.start), width: `calc(${pct(s.end - s.start)})`, minWidth: 8 }}
              onPointerDown={(e) => { if (e.shiftKey || e.ctrlKey || e.metaKey) { e.stopPropagation(); onSelectSeg(s.id, true); return; } onSelectSeg(s.id); begin(e, { kind: 'seg', id: s.id, off: tAt(e.clientX) - s.start, len: s.end - s.start }); }}
              title={`${(s.scale ?? edits.zoom.scale).toFixed(1)}× zoom`}
            >
              <span className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize" onPointerDown={(e) => { if (e.shiftKey || e.ctrlKey || e.metaKey) return; e.stopPropagation(); onSelectSeg(s.id); begin(e, { kind: 'seg0', id: s.id }); }} />
              <ZoomIn size={11} className="pointer-events-none" />
              <span className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" onPointerDown={(e) => { if (e.shiftKey || e.ctrlKey || e.metaKey) return; e.stopPropagation(); onSelectSeg(s.id); begin(e, { kind: 'seg1', id: s.id }); }} />
            </div>
          ))}
        </div>
        {/* clip lane */}
        <div className="absolute inset-x-0 top-[34px] h-9 overflow-hidden rounded-md bg-teal-800">
          <div className="absolute inset-y-0 bg-gradient-to-r from-brand to-teal-600" style={{ left: pct(edits.trim[0]), right: `calc(100% - ${pct(edits.trim[1])})` }} />
          {clicks.map((c, i) => <span key={i} className="absolute top-1 h-2 w-2 -translate-x-1/2 rounded-full bg-gold" style={{ left: pct(c.t) }} title="Click" />)}
          {keys.map((k, i) => <span key={i} className="absolute bottom-1 h-1.5 w-0.5 -translate-x-1/2 bg-teal-200" style={{ left: pct(k.t) }} />)}
        </div>
        {/* trimmed-out shading */}
        <div className="pointer-events-none absolute bottom-0 top-[34px] left-0 rounded-l-md bg-black/50" style={{ width: pct(edits.trim[0]), height: 36 }} />
        <div className="pointer-events-none absolute top-[34px] right-0 rounded-r-md bg-black/50" style={{ width: `calc(100% - ${pct(edits.trim[1])})`, height: 36 }} />
        {/* trim handles */}
        <div className="absolute top-[30px] h-11 w-3 -translate-x-full cursor-ew-resize rounded-l-md bg-gold" style={{ left: pct(edits.trim[0]) }} onPointerDown={(e) => begin(e, { kind: 'trim0' })} title="Trim start">
          <span className="absolute inset-y-3 left-1 w-0.5 rounded bg-teal-900/50" />
        </div>
        <div className="absolute top-[30px] h-11 w-3 cursor-ew-resize rounded-r-md bg-gold" style={{ left: pct(edits.trim[1]) }} onPointerDown={(e) => begin(e, { kind: 'trim1' })} title="Trim end">
          <span className="absolute inset-y-3 right-1 w-0.5 rounded bg-teal-900/50" />
        </div>
        {/* playhead */}
        <div className="pointer-events-none absolute bottom-1 top-4 w-0.5 bg-white shadow" style={{ left: pct(time) }}>
          <span className="absolute -left-[5px] -top-1 h-3 w-3 rounded-full bg-white" />
        </div>
      </div>
    </div>
  );
}
