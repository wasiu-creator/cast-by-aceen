// Cast production server: serves the built app and the local share API.
// HTTP and HTTPS share one port (PORT, default 3450): the first byte of each
// connection decides. Screen capture APIs need a secure context, so LAN users
// open https://<host>:3450 while http://localhost:3450 keeps working.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const PORT = Number(process.env.PORT ?? 3450);
const HOST = process.env.HOST ?? '0.0.0.0';
const certFile = process.env.TLS_CERT ?? path.join(root, 'certs/cast.crt');
const keyFile = process.env.TLS_KEY ?? path.join(root, 'certs/cast.key');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.txt': 'text/plain',
};

if (!existsSync(path.join(dist, 'index.html'))) {
  console.error('dist/ is missing — run `npm run build` first.');
  process.exit(1);
}

const api = createApi({ dataDir: process.env.DATA_DIR ?? path.join(root, 'data') });

async function serveStatic(req, res) {
  const url = new URL(req.url ?? '/', 'http://cast.local');
  let rel = decodeURIComponent(url.pathname);
  let file = path.join(dist, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  let s = await stat(file).catch(() => null);
  if (!s || s.isDirectory()) { file = path.join(dist, 'index.html'); s = await stat(file); rel = '/index.html'; }
  const ext = path.extname(file).toLowerCase();
  const immutable = rel.startsWith('/assets/');
  res.writeHead(200, {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'content-length': s.size,
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'display-capture=(self), camera=(self), microphone=(self), clipboard-write=(self)',
  });
  if (req.method === 'HEAD') res.end(); else createReadStream(file).pipe(res);
}

async function handler(req, res) {
  try {
    if (await api(req, res)) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    await serveStatic(req, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}

const httpServer = http.createServer(handler);
let httpsServer = null;
if (existsSync(certFile) && existsSync(keyFile)) {
  httpsServer = https.createServer({ cert: readFileSync(certFile), key: readFileSync(keyFile) }, handler);
}

const front = net.createServer((socket) => {
  socket.once('data', (buf) => {
    socket.pause();
    socket.unshift(buf);
    const target = httpsServer && buf[0] === 0x16 ? httpsServer : httpServer;
    target.emit('connection', socket);
    process.nextTick(() => socket.resume());
  });
  socket.on('error', () => socket.destroy());
});

front.listen(PORT, HOST, () => {
  console.log(`Cast listening on ${HOST}:${PORT} — http${httpsServer ? ' + https (same port)' : ' only (run `npm run cert` for https)'}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { front.close(); process.exit(0); });
