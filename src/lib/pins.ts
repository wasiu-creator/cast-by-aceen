// "Pin to screen": an always-on-top reference window (Document Picture-in-Picture
// in Chromium), with an in-app floating pin as the fallback.
import { useSyncExternalStore } from 'react';
import { desktop } from './desktop';

export interface Pin { id: string; url: string; w: number; h: number; name: string }
let pins: Pin[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

export const pinStore = {
  subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  get: () => pins,
  add: (p: Pin) => { pins = [...pins, p]; emit(); },
  remove: (id: string) => { pins = pins.filter((p) => p.id !== id); emit(); },
};
export const usePins = () => useSyncExternalStore(pinStore.subscribe, pinStore.get);

interface DocPiP { requestWindow(o: { width: number; height: number }): Promise<Window> }

/** Returns 'desktop' for a native pin, 'window' for a browser always-on-top window, 'inline' for the in-app fallback. */
export async function pinImage(blob: Blob, w: number, h: number, name: string): Promise<'desktop' | 'window' | 'inline'> {
  if (desktop) { await desktop.pin(await blob.arrayBuffer(), w, h, name); return 'desktop'; }
  const url = URL.createObjectURL(blob);
  const dpip = (window as unknown as { documentPictureInPicture?: DocPiP }).documentPictureInPicture;
  if (dpip) {
    try {
      const max = 520;
      const s = Math.min(1, max / Math.max(w, h));
      const win = await dpip.requestWindow({ width: Math.max(160, Math.round(w * s)), height: Math.max(120, Math.round(h * s)) });
      const d = win.document;
      d.title = `📌 ${name}`;
      d.body.style.cssText = 'margin:0;background:#002E32;display:flex;align-items:center;justify-content:center;height:100vh;overflow:hidden';
      const img = d.createElement('img');
      img.src = url;
      img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;display:block';
      d.body.appendChild(img);
      win.addEventListener('pagehide', () => setTimeout(() => URL.revokeObjectURL(url), 1000));
      return 'window';
    } catch { /* fall through */ }
  }
  pinStore.add({ id: Math.random().toString(36).slice(2), url, w, h, name });
  return 'inline';
}
