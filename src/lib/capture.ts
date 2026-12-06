// Browser capture helpers (getDisplayMedia / getUserMedia).
import { sleep } from './util';

export type CaptureMode = 'monitor' | 'window' | 'browser';

export function captureSupport() {
  const secure = window.isSecureContext;
  const display = !!navigator.mediaDevices?.getDisplayMedia;
  return {
    secure,
    display,
    user: !!navigator.mediaDevices?.getUserMedia,
    recorder: typeof MediaRecorder !== 'undefined',
    webcodecs: typeof VideoEncoder !== 'undefined',
    docPip: 'documentPictureInPicture' in window,
    clipboardImage: typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write,
  };
}

export interface DisplayOptions {
  mode: CaptureMode;
  fps?: number;
  width?: number;
  height?: number;
  systemAudio?: boolean;
  hideCursor?: boolean;
}

export async function getDisplay(opts: DisplayOptions): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error(window.isSecureContext
      ? 'This browser cannot capture the screen. Use a current Chrome, Edge or Firefox.'
      : 'Screen capture needs a secure page. Open Cast over https:// or at http://localhost:3450.');
  }
  const video: MediaTrackConstraints & Record<string, unknown> = {
    displaySurface: opts.mode,
    frameRate: { ideal: opts.fps ?? 30, max: opts.fps ?? 30 },
  };
  if (opts.width && opts.height) { video.width = { ideal: opts.width }; video.height = { ideal: opts.height }; }
  if (opts.hideCursor) video.cursor = 'never';
  const constraints: DisplayMediaStreamOptions & Record<string, unknown> = {
    video,
    audio: opts.systemAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
    monitorTypeSurfaces: 'include',
    systemAudio: opts.systemAudio ? 'include' : 'exclude',
  };
  if (opts.mode === 'browser') constraints.preferCurrentTab = false;
  return navigator.mediaDevices.getDisplayMedia(constraints);
}

export function surfaceOf(stream: MediaStream): string {
  const s = stream.getVideoTracks()[0]?.getSettings() as MediaTrackSettings & { displaySurface?: string };
  return s?.displaySurface ?? 'monitor';
}

export function cursorCaptured(stream: MediaStream): boolean {
  const s = stream.getVideoTracks()[0]?.getSettings() as MediaTrackSettings & { cursor?: string };
  return s?.cursor !== 'never';
}

/** Attach a stream to a muted, hidden video element and wait for frames. */
export async function streamVideo(stream: MediaStream): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = stream;
  await v.play();
  if (!v.videoWidth) await new Promise((r) => v.addEventListener('resize', r, { once: true }));
  return v;
}

/** Grab a single full-resolution frame from a display stream. */
export async function grabFrame(stream: MediaStream): Promise<HTMLCanvasElement> {
  const v = await streamVideo(stream);
  // Give the compositor a moment so the first frame isn't stale or black.
  await sleep(180);
  await new Promise<void>((r) => {
    if ('requestVideoFrameCallback' in v) (v as HTMLVideoElement).requestVideoFrameCallback(() => r());
    else setTimeout(r, 50);
  });
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext('2d')!.drawImage(v, 0, 0);
  v.srcObject = null;
  return c;
}

export function stopStream(s?: MediaStream | null) {
  s?.getTracks().forEach((t) => t.stop());
}

export async function listDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return {
      mics: all.filter((d) => d.kind === 'audioinput'),
      cams: all.filter((d) => d.kind === 'videoinput'),
    };
  } catch { return { mics: [], cams: [] }; }
}

/** A live audio level meter (0..1) for any stream with audio. */
export function levelMeter(ctx: AudioContext, stream: MediaStream, onLevel: (v: number) => void) {
  if (!stream.getAudioTracks().length) return () => {};
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  let raf = 0;
  let level = 0;
  const tick = () => {
    an.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
    const db = 20 * Math.log10(peak || 1e-5);
    const v = Math.max(0, Math.min(1, (db + 54) / 54));
    level = v > level ? v : level * 0.9 + v * 0.1;
    onLevel(level);
    raf = requestAnimationFrame(tick);
  };
  tick();
  return () => { cancelAnimationFrame(raf); src.disconnect(); };
}

export function pickRecorderMime(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? '';
}
