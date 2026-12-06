// Creates a self-signed certificate in ./certs so browsers on other machines
// get a secure context (screen capture is blocked on plain-HTTP LAN addresses).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'certs');
mkdirSync(dir, { recursive: true });
if (existsSync(path.join(dir, 'cast.crt')) && !process.argv.includes('--force')) {
  console.log('certs/cast.crt already exists (pass --force to replace it).');
  process.exit(0);
}

const extra = (process.env.CERT_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const ips = new Set(['127.0.0.1']);
for (const list of Object.values(os.networkInterfaces())) for (const i of list ?? []) if (i.family === 'IPv4') ips.add(i.address);
const dns = new Set(['localhost', os.hostname(), ...extra.filter((h) => !/^\d+\.\d+\.\d+\.\d+$/.test(h))]);
for (const h of extra) if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) ips.add(h);
const san = [...[...dns].map((d) => `DNS:${d}`), ...[...ips].map((i) => `IP:${i}`)].join(',');

const cnf = path.join(dir, 'openssl.cnf');
writeFileSync(cnf, `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=Cast by ACEEN (local)\n[v3]\nsubjectAltName=${san}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825',
  '-keyout', path.join(dir, 'cast.key'), '-out', path.join(dir, 'cast.crt'), '-config', cnf], { stdio: 'inherit' });
console.log(`Created certs/cast.crt for ${san}`);
