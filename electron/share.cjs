// Share destinations for the "Link" button. Each person picks their own in Settings:
//   off     – no uploads at all
//   server  – a Cast server (POST /api/share) that returns a link
//   folder  – any folder, e.g. one kept in sync by OneDrive, Google Drive, Dropbox or Box
//   sftp    – any SFTP server (Files.com, your own host, …)
// For folder and SFTP an optional "public link prefix" turns the uploaded file name into a link.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/;
const EXT = { 'video/mp4': 'mp4', 'image/gif': 'gif', 'image/png': 'png', 'image/jpeg': 'jpg', 'video/webm': 'webm' };

function defaultShare(defaults) {
  const server = process.env.CAST_SHARE_SERVER || defaults.shareServer || '';
  return {
    mode: server ? 'server' : 'off',
    server,
    folder: '',
    folderLinkBase: '',
    sftp: { host: '', port: 22, username: '', password: '', privateKeyPath: '', dir: '/', linkBase: '' },
  };
}

/** Old settings had a single `shareServer` string. */
function migrate(saved, defaults) {
  const d = defaultShare(defaults);
  if (saved.share) return { ...d, ...saved.share, sftp: { ...d.sftp, ...(saved.share.sftp || {}) } };
  if (typeof saved.shareServer === 'string') return { ...d, mode: saved.shareServer ? 'server' : 'off', server: saved.shareServer };
  return d;
}

/** Secrets are encrypted with the OS keychain (DPAPI on Windows) and never sent to the UI. */
function makeSecrets(safeStorage) {
  const can = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
  return {
    seal: (plain) => (!plain ? '' : can() ? `enc:${safeStorage.encryptString(plain).toString('base64')}` : `raw:${Buffer.from(plain).toString('base64')}`),
    open: (sealed) => {
      if (!sealed) return '';
      if (sealed.startsWith('enc:')) { try { return safeStorage.decryptString(Buffer.from(sealed.slice(4), 'base64')); } catch { return ''; } }
      if (sealed.startsWith('raw:')) return Buffer.from(sealed.slice(4), 'base64').toString();
      return '';
    },
  };
}

/** What the renderer may see: the password is replaced by a flag. */
function publicView(share) {
  const { password, ...sftp } = share.sftp;
  return { ...share, sftp: { ...sftp, hasPassword: !!password } };
}

/** Merge a patch from the UI. `sftp.password`: string sets it, null clears it, undefined keeps it. */
function applyPatch(share, patch, secrets) {
  if (!patch) return share;
  const next = { ...share, ...patch, sftp: { ...share.sftp } };
  if (patch.sftp) {
    const { password, hasPassword: _ignored, ...rest } = patch.sftp;
    Object.assign(next.sftp, rest);
    if (password === null) next.sftp.password = '';
    else if (typeof password === 'string' && password) next.sftp.password = secrets.seal(password);
    next.sftp.port = Number(next.sftp.port) || 22;
  }
  if (!['off', 'server', 'folder', 'sftp'].includes(next.mode)) next.mode = 'off';
  return next;
}

function fileName(type, name) {
  const ext = EXT[type] || 'bin';
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const base = (name || `Cast ${stamp}`).replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').trim().slice(0, 100) || 'Cast';
  const rand = Math.random().toString(36).slice(2, 7);   // keeps names unguessable and unique
  return `${base}-${rand}.${ext}`;
}

const joinLink = (base, file) => (base ? base.replace(/\/*$/, '/') + encodeURIComponent(file) : null);

// ------------------------------------------------------------------ server
function uploadToServer(server, data, type, onProgress) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL('/api/share', server); } catch { reject(new Error('The Cast server address in Settings is not a valid URL.')); return; }
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method: 'POST',
      headers: { 'content-type': type, 'content-length': data.length },
      // Self-signed certificates are accepted only for servers on the local network.
      rejectUnauthorized: !PRIVATE_HOST.test(url.hostname),
      timeout: 120000,
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        let j = {};
        try { j = JSON.parse(body); } catch { /* not JSON */ }
        if (res.statusCode < 200 || res.statusCode >= 300) { reject(new Error(j.error || `Share failed (${res.statusCode})`)); return; }
        resolve({ url: new URL(j.path, server).toString(), expiresAt: j.expiresAt, where: url.host });
      });
    });
    req.on('error', (e) => reject(new Error(`Could not reach the Cast server: ${e.message}`)));
    req.on('timeout', () => req.destroy(new Error('timed out')));
    const CH = 256 * 1024;
    let off = 0;
    const pump = () => {
      while (off < data.length) {
        const end = Math.min(data.length, off + CH);
        const ok = req.write(data.subarray(off, end));
        off = end;
        onProgress(off / data.length);
        if (!ok) { req.once('drain', pump); return; }
      }
      req.end();
    };
    pump();
  });
}

function pingServer(server) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL('/api/health', server); } catch { reject(new Error('Not a valid URL.')); return; }
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(url, { rejectUnauthorized: !PRIVATE_HOST.test(url.hostname), timeout: 8000 }, (res) => {
      res.resume();
      res.statusCode === 200 ? resolve(`Connected to ${url.host}.`) : reject(new Error(`The server answered ${res.statusCode}. Is it a Cast server?`));
    });
    req.on('error', (e) => reject(new Error(`Could not reach ${url.host}: ${e.message}`)));
    req.on('timeout', () => req.destroy(new Error('timed out')));
  });
}

// ------------------------------------------------------------------ folder
async function copyToFolder(folder, data, file, onProgress) {
  if (!folder) throw new Error('Choose a share folder in Settings → Share links.');
  await fsp.mkdir(folder, { recursive: true });
  const target = path.join(folder, file);
  const fh = await fsp.open(target, 'w');
  try {
    const CH = 4 * 1024 * 1024;
    for (let off = 0; off < data.length; off += CH) {
      await fh.write(data, off, Math.min(CH, data.length - off));
      onProgress(Math.min(1, (off + CH) / data.length));
    }
  } finally { await fh.close(); }
  return target;
}

/** Folders kept in sync by common cloud drives, if they exist on this computer. */
function cloudFolders() {
  const home = os.homedir();
  const out = [];
  const add = (name, p) => { if (p && !out.some((x) => x.path === p)) { try { if (fs.statSync(p).isDirectory()) out.push({ name, path: p }); } catch { /* missing */ } } };
  for (const [k, label] of [['OneDriveCommercial', 'OneDrive (work)'], ['OneDriveConsumer', 'OneDrive'], ['OneDrive', 'OneDrive']]) add(label, process.env[k]);
  try { for (const d of fs.readdirSync(home)) if (/^OneDrive/i.test(d)) add(d.replace(/^OneDrive - /i, 'OneDrive — '), path.join(home, d)); } catch { /* */ }
  if (process.platform === 'win32') {
    for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') { add('Google Drive', `${L}:\\My Drive`); add('Google Drive', `${L}:\\Shared drives`); }
  }
  add('Google Drive', path.join(home, 'Google Drive'));
  add('Google Drive', path.join(home, 'My Drive'));
  add('Dropbox', path.join(home, 'Dropbox'));
  add('Box', path.join(home, 'Box'));
  add('iCloud Drive', path.join(home, 'iCloudDrive'));
  if (process.platform === 'darwin') {
    try {
      for (const d of fs.readdirSync(path.join(home, 'Library', 'CloudStorage'))) {
        const name = d.startsWith('GoogleDrive') ? 'Google Drive' : d.startsWith('OneDrive') ? 'OneDrive' : d.startsWith('Dropbox') ? 'Dropbox' : d.startsWith('Box') ? 'Box' : d;
        add(name, path.join(home, 'Library', 'CloudStorage', d, d.startsWith('GoogleDrive') ? 'My Drive' : ''));
      }
    } catch { /* none */ }
  }
  return out;
}

// ------------------------------------------------------------------ SFTP
function sftpConnect(cfg, secrets) {
  const { Client } = require('ssh2');
  if (!cfg.host) throw new Error('Enter the SFTP host in Settings → Share links.');
  if (!cfg.username) throw new Error('Enter the SFTP user name in Settings → Share links.');
  const opts = { host: cfg.host.trim(), port: Number(cfg.port) || 22, username: cfg.username, readyTimeout: 15000, keepaliveInterval: 10000 };
  const pw = secrets.open(cfg.password);
  if (cfg.privateKeyPath) {
    opts.privateKey = fs.readFileSync(cfg.privateKeyPath);
    if (pw) opts.passphrase = pw;
  } else if (pw) opts.password = pw;
  else throw new Error('Enter the SFTP password or choose a private key in Settings → Share links.');
  return new Promise((resolve, reject) => {
    const c = new Client();
    c.on('ready', () => c.sftp((err, sftp) => (err ? (c.end(), reject(err)) : resolve({ c, sftp }))));
    c.on('error', (e) => reject(new Error(`SFTP: ${e.level === 'client-authentication' ? 'the user name or password/key was not accepted' : e.message}`)));
    c.connect(opts);
  });
}

const sftpP = (sftp, fn, ...a) => new Promise((res, rej) => sftp[fn](...a, (e, v) => (e ? rej(e) : res(v))));

async function sftpMkdirp(sftp, dir) {
  const parts = dir.replace(/\\/g, '/').split('/').filter(Boolean);
  let cur = dir.startsWith('/') ? '' : '.';
  for (const p of parts) {
    cur = `${cur}/${p}`;
    try { await sftpP(sftp, 'stat', cur); } catch { await sftpP(sftp, 'mkdir', cur).catch(() => {}); }
  }
}

async function uploadSftp(cfg, secrets, data, file, onProgress) {
  const { c, sftp } = await sftpConnect(cfg, secrets);
  try {
    const dir = (cfg.dir || '/').replace(/\\/g, '/');
    await sftpMkdirp(sftp, dir);
    const remote = `${dir.replace(/\/*$/, '')}/${file}`;
    await new Promise((resolve, reject) => {
      const ws = sftp.createWriteStream(remote);
      ws.on('error', reject);
      ws.on('close', resolve);
      const CH = 256 * 1024;
      let off = 0;
      const pump = () => {
        while (off < data.length) {
          const end = Math.min(data.length, off + CH);
          const ok = ws.write(data.subarray(off, end));
          off = end;
          onProgress(off / data.length);
          if (!ok) { ws.once('drain', pump); return; }
        }
        ws.end();
      };
      pump();
    });
    return remote;
  } finally { c.end(); }
}

async function testSftp(cfg, secrets) {
  const { c, sftp } = await sftpConnect(cfg, secrets);
  try {
    const dir = (cfg.dir || '/').replace(/\\/g, '/');
    await sftpMkdirp(sftp, dir);
    await sftpP(sftp, 'readdir', dir);
    return `Connected to ${cfg.host} — ${dir} is ready.`;
  } finally { c.end(); }
}

// ------------------------------------------------------------------ entry points
async function share(cfg, secrets, data, type, name, onProgress) {
  const file = fileName(type, name);
  switch (cfg.mode) {
    case 'server':
      if (!cfg.server) throw new Error('Enter the Cast server address in Settings → Share links.');
      return uploadToServer(cfg.server, data, type, onProgress);
    case 'folder': {
      const target = await copyToFolder(cfg.folder, data, file, onProgress);
      return { url: joinLink(cfg.folderLinkBase, file), path: target, where: cfg.folder };
    }
    case 'sftp': {
      const remote = await uploadSftp(cfg.sftp, secrets, data, file, onProgress);
      return { url: joinLink(cfg.sftp.linkBase, file), remote, where: `${cfg.sftp.host}:${remote}` };
    }
    default:
      throw new Error('Sharing is off. Choose where links go in Settings → Share links.');
  }
}

async function test(cfg, secrets) {
  switch (cfg.mode) {
    case 'server': return pingServer(cfg.server);
    case 'folder': {
      if (!cfg.folder) throw new Error('Choose a folder first.');
      await fsp.mkdir(cfg.folder, { recursive: true });
      const probe = path.join(cfg.folder, `.cast-test-${Date.now()}`);
      await fsp.writeFile(probe, 'ok'); await fsp.unlink(probe);
      return `Cast can write to ${cfg.folder}.`;
    }
    case 'sftp': return testSftp(cfg.sftp, secrets);
    default: return 'Sharing is off.';
  }
}

module.exports = { defaultShare, migrate, makeSecrets, publicView, applyPatch, share, test, cloudFolders, PRIVATE_HOST };
