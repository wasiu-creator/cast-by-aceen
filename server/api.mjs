// Cast API — shared by the Vite dev server and the production server.
// Kept dependency-free so it drops straight into a Docker image.
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const EXT_BY_TYPE = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'image/gif': 'gif',
  'image/png': 'png',
  'image/jpeg': 'jpg',
};
const TYPE_BY_EXT = Object.fromEntries(Object.entries(EXT_BY_TYPE).map(([t, e]) => [e, t]));

export function createApi(opts = {}) {
  const dataDir = path.resolve(opts.dataDir ?? process.env.DATA_DIR ?? './data');
  const shareDir = path.join(dataDir, 'shares');
  const ttlMs = Number(process.env.SHARE_TTL_HOURS ?? 72) * 3600_000;
  const maxBytes = Number(process.env.SHARE_MAX_MB ?? 1024) * 1024 * 1024;
  const ready = mkdir(shareDir, { recursive: true });
  // Desktop installers built by `npm run dist:*` (see electron-builder.yml) are offered for download.
  const downloadsDir = path.resolve(opts.downloadsDir ?? process.env.DOWNLOADS_DIR ?? './release');
  const INSTALLER = /^Cast-[\w.-]+\.(exe|AppImage|dmg|zip|deb)$/;
  const platformOf = (f) => (f.endsWith('.exe') ? 'windows' : f.endsWith('.dmg') || f.includes('-mac') ? 'mac' : 'linux');

  async function sweep() {
    try {
      const now = Date.now();
      for (const f of await readdir(shareDir)) {
        const p = path.join(shareDir, f);
        const s = await stat(p);
        if (now - s.mtimeMs > ttlMs) await unlink(p).catch(() => {});
      }
    } catch { /* directory may not exist yet */ }
  }
  setInterval(sweep, 3600_000).unref();
  ready.then(sweep);

  function json(res, code, body) {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  /** @returns {Promise<boolean>} true when the request was handled */
  return async function api(req, res) {
    const url = new URL(req.url ?? '/', 'http://cast.local');

    if (url.pathname === '/api/health') {
      json(res, 200, { ok: true, app: 'cast', version: process.env.npm_package_version ?? '1.2.0', time: new Date().toISOString() });
      return true;
    }

    if (url.pathname === '/api/downloads') {
      let files = [];
      try { files = (await readdir(downloadsDir)).filter((f) => INSTALLER.test(f) && !f.endsWith('.blockmap')); } catch { /* none built */ }
      const out = [];
      for (const f of files) { const s = await stat(path.join(downloadsDir, f)); out.push({ file: f, platform: platformOf(f), size: s.size, url: `/download/${encodeURIComponent(f)}` }); }
      json(res, 200, { downloads: out });
      return true;
    }

    const dl = url.pathname.match(/^\/download\/([^/]+)$/);
    if (dl && (req.method === 'GET' || req.method === 'HEAD')) {
      const name = decodeURIComponent(dl[1]);
      if (!INSTALLER.test(name)) { json(res, 404, { error: 'Not found' }); return true; }
      const file = path.join(downloadsDir, name);
      let s;
      try { s = await stat(file); } catch { json(res, 404, { error: 'Not found' }); return true; }
      // Range support lets browsers resume a dropped download and lets the web app fetch it in chunks.
      const etag = `"${s.size.toString(16)}-${Math.floor(s.mtimeMs).toString(16)}"`;
      const base = {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${name}"`,
        'cache-control': 'no-cache',
        'accept-ranges': 'bytes',
        etag,
        'last-modified': s.mtime.toUTCString(),
      };
      let start = 0, end = s.size - 1, partial = false;
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
      const ifRange = req.headers['if-range'];
      if (range && (!ifRange || ifRange === etag || ifRange === base['last-modified'])) {
        if (range[1] === '') { start = Math.max(0, s.size - Number(range[2])); }
        else { start = Number(range[1]); if (range[2] !== '') end = Math.min(end, Number(range[2])); }
        if (start > end || start >= s.size) {
          res.writeHead(416, { ...base, 'content-range': `bytes */${s.size}` }); res.end(); return true;
        }
        partial = true;
      }
      res.writeHead(partial ? 206 : 200, {
        ...base,
        'content-length': end - start + 1,
        ...(partial ? { 'content-range': `bytes ${start}-${end}/${s.size}` } : {}),
      });
      if (req.method === 'HEAD') { res.end(); return true; }
      const stream = createReadStream(file, { start, end });
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
      return true;
    }

    if (url.pathname === '/api/share' && req.method === 'POST') {
      await ready;
      const type = String(req.headers['content-type'] ?? '').split(';')[0].trim();
      const ext = EXT_BY_TYPE[type];
      if (!ext) { json(res, 415, { error: `Unsupported type ${type}` }); return true; }
      const declared = Number(req.headers['content-length'] ?? 0);
      if (declared > maxBytes) { json(res, 413, { error: 'File too large' }); return true; }
      const id = randomBytes(9).toString('base64url');
      const file = path.join(shareDir, `${id}.${ext}`);
      let size = 0;
      let aborted = false;
      const out = createWriteStream(file);
      await new Promise((resolve) => {
        req.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes && !aborted) { aborted = true; req.unpipe(out); out.destroy(); resolve(); }
        });
        req.pipe(out);
        out.on('finish', resolve);
        out.on('error', () => { aborted = true; resolve(); });
        req.on('error', () => { aborted = true; resolve(); });
      });
      if (aborted) { await unlink(file).catch(() => {}); json(res, 413, { error: 'Upload failed or too large' }); return true; }
      json(res, 201, { id, path: `/s/${id}.${ext}`, expiresAt: new Date(Date.now() + ttlMs).toISOString(), size });
      return true;
    }

    const m = url.pathname.match(/^\/s\/([A-Za-z0-9_-]{6,32})\.(mp4|webm|gif|png|jpg)$/);
    if (m && (req.method === 'GET' || req.method === 'HEAD')) {
      const file = path.join(shareDir, `${m[1]}.${m[2]}`);
      let s;
      try { s = await stat(file); } catch { json(res, 404, { error: 'Link expired or not found' }); return true; }
      const type = TYPE_BY_EXT[m[2]];
      const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, s.size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), s.size - 1) : s.size - 1;
        res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${start}-${end}/${s.size}`, 'content-length': end - start + 1, 'accept-ranges': 'bytes' });
        if (req.method === 'HEAD') res.end(); else createReadStream(file, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { 'content-type': type, 'content-length': s.size, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600' });
        if (req.method === 'HEAD') res.end(); else createReadStream(file).pipe(res);
      }
      return true;
    }
    return false;
  };
}
