// Copy / share helpers. In the desktop app, files go on the OS clipboard natively.
// In a browser only PNG images can be copied, so for MP4 and GIF Cast falls back
// to a share link served by a Cast server (no cloud) and a drag-out file chip.
import { desktop, type ShareResult } from './desktop';

export async function copyImage(blob: Blob): Promise<void> {
  let png = blob;
  if (desktop && blob.type === 'image/png') { await desktop.copyImage(await blob.arrayBuffer()); return; }
  if (blob.type !== 'image/png') {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    png = await new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('encode failed'))), 'image/png'));
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

export async function tryCopyFile(blob: Blob, name = 'cast-export'): Promise<boolean> {
  if (desktop) { try { return await desktop.copyFile(await blob.arrayBuffer(), name); } catch { return false; } }
  try {
    if (typeof ClipboardItem === 'undefined') return false;
    if ('supports' in ClipboardItem && !(ClipboardItem as unknown as { supports(t: string): boolean }).supports(blob.type)) return false;
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
    return true;
  } catch { return false; }
}

/**
 * Sends the file to the share destination and returns where it went. In the browser that is
 * always the Cast server it came from; the desktop app uses the destination picked in Settings.
 * `onProgress` gets 0..1 while uploading.
 */
export async function createShareLink(blob: Blob, onProgress?: (p: number) => void, name?: string): Promise<ShareResult> {
  if (desktop) {
    const off = onProgress ? desktop.onShareProgress(onProgress) : null;
    try { return await desktop.share(await blob.arrayBuffer(), blob.type, name); } finally { off?.(); }
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/share');
    xhr.setRequestHeader('content-type', blob.type);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      const j = xhr.response ?? {};
      if (xhr.status < 200 || xhr.status >= 300) { reject(new Error(j.error ?? `Share failed (${xhr.status})`)); return; }
      resolve({ url: new URL(j.path, location.origin).toString(), expiresAt: j.expiresAt, where: location.host });
    };
    xhr.onerror = () => reject(new Error('Could not reach the Cast server to create a link.'));
    xhr.send(blob);
  });
}

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}

/** Lets a file be dragged out of the app onto the desktop or into a chat or ticket. */
export function setDragFile(e: React.DragEvent, blob: Blob, filename: string, url: string) {
  e.dataTransfer.effectAllowed = 'copy';
  e.dataTransfer.setData('DownloadURL', `${blob.type}:${filename}:${url}`);
  e.dataTransfer.setData('text/uri-list', url);
  try { e.dataTransfer.items.add(new File([blob], filename, { type: blob.type })); } catch { /* read-only in most browsers */ }
}

/** Copies the link (or, with no public link, the file's location) and says what happened. */
export async function announceShare(r: ShareResult, toast: (kind: 'success' | 'info' | 'error', text: React.ReactNode, action?: { label: string; run: () => void }) => void) {
  if (r.url) {
    await copyText(r.url);
    toast('success', <>Link copied: <span className="font-mono text-xs">{r.url}</span></>);
    return r.url;
  }
  const where = r.path ?? r.remote ?? r.where ?? '';
  await copyText(where);
  toast('info', <>Sent to <span className="font-mono text-xs">{where}</span> (location copied). Add a public link prefix in Settings → Share links to get a link.</>,
    r.path && desktop ? { label: 'Show', run: () => desktop!.showItemInFolder(r.path!) } : undefined);
  return where;
}
