// Drives the packaged desktop app over CDP (headless, no tray): bridge, Home, recorder UI, settings, save, share-with-progress, pin window.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// usage: node tests/desktop.mjs release/linux-unpacked/cast   (needs a Cast server on :3450 for the share check)
const bin = process.argv[2] ?? 'release/linux-unpacked/cast';
const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'cast-ud-'));
const out = process.env.OUT ?? new URL('./out/', import.meta.url).pathname;
fs.mkdirSync(out, { recursive: true });
fs.rmSync('/tmp/cast-pkg-test', { recursive: true, force: true });
const proc = spawn(bin, ['--no-sandbox', '--ozone-platform=headless', '--disable-gpu', `--user-data-dir=${ud}`, '--remote-debugging-port=9333'], { env: { ...process.env, CAST_NO_TRAY: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; proc.stdout.on('data', (d) => (log += d)); proc.stderr.on('data', (d) => (log += d));
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', n, x); };
let browser;
for (let i = 0; i < 40 && !browser; i++) { await new Promise((r) => setTimeout(r, 500)); browser = await chromium.connectOverCDP('http://127.0.0.1:9333').catch(() => null); }
const ctx = browser.contexts()[0];
let page = ctx.pages().find((p) => p.url().startsWith('cast://'));
for (let i = 0; i < 20 && !page; i++) { await new Promise((r) => setTimeout(r, 500)); page = ctx.pages().find((p) => p.url().startsWith('cast://')); }
await page.waitForSelector('nav[aria-label=Folders]', { timeout: 20000 });
check('packaged app loads Home from cast://', page.url().startsWith('cast://app/'), page.url());
const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
const r = await page.evaluate(async () => {
  const d = window.castDesktop;
  const o = { version: d.version, platform: d.platform, link: d.link };
  const fresh = await d.getSettings();
  o.defaultShare = fresh.share?.mode;
  o.leaksIp = /\b(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+/.test(JSON.stringify(fresh));
  const png = await (await fetch('/favicon-32x32.png')).arrayBuffer();
  if (!d.link) {
    // build without Link: no share settings, and the main process has no share handler at all
    o.settingsHaveShare = 'share' in fresh;
    try { await d.share(png, 'image/png'); o.shareCall = 'answered'; } catch (e) { o.shareCall = e.message; }
    try { await d.setSettings({ saveFolder: '/tmp/cast-pkg-test', hotkeys: { region: 'Alt+Shift+S' } }); o.hotkeyOk = true; } catch (e) { o.hotkeyOk = e.message; }
    o.saved = await d.saveFile(new TextEncoder().encode('hello').buffer, 'Test export.txt', 'Cast/Training', false);
    await d.pin(png, 32, 32, 'Probe');
    return o;
  }
  const s = await d.setSettings({ saveFolder: '/tmp/cast-pkg-test', share: { mode: 'server', server: 'http://localhost:3450' } });
  o.saveFolder = s.saveFolder;
  o.saved = await d.saveFile(new TextEncoder().encode('hello').buffer, 'Test export.txt', 'Cast/Training', false);
  const prog = []; const off = d.onShareProgress((p) => prog.push(p));
  try { o.share = (await d.share(png, 'image/png')).url; } catch (e) { o.share = 'ERR ' + e.message; }
  off(); o.progress = prog.length ? prog[prog.length - 1] : null;
  // folder destination (e.g. a cloud-drive sync folder)
  await d.setSettings({ share: { mode: 'folder', folder: '/tmp/cast-pkg-test/share', folderLinkBase: '' } });
  o.folderShare = await d.share(png, 'image/png', 'Folder probe');
  await d.setSettings({ share: { mode: 'folder', folderLinkBase: 'https://files.example.com/cast' } });
  o.folderLink = (await d.share(png, 'image/png', 'Linked')).url;
  await d.setSettings({ share: { mode: 'off' } });
  try { await d.share(png, 'image/png'); o.offErr = 'no error'; } catch (e) { o.offErr = e.message; }
  try { await d.setSettings({ hotkeys: { region: 'Alt+Shift+S' } }); o.hotkeyOk = true; } catch (e) { o.hotkeyOk = e.message; }
  await d.pin(png, 32, 32, 'Probe');
  return o;
});
// EXPECT_VERSION for builds stamped with CAST_VERSION (e.g. 1.1.1 without Link)
const pkgVersion = process.env.EXPECT_VERSION ?? JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const link = r.link !== false;
check('app version from package', r.version === pkgVersion, r.version);
check('no server address baked in', !r.leaksIp);
if (link) {
  check('fresh install: sharing off', r.defaultShare === 'off', r.defaultShare);
  check('share to a folder copies the file, no link without a prefix', r.folderShare.url === null && fs.existsSync(r.folderShare.path) && r.folderShare.path.startsWith('/tmp/cast-pkg-test/share/Folder probe-'), r.folderShare.path);
  check('share to a folder with a public prefix returns a link', /^https:\/\/files\.example\.com\/cast\/Linked-\w+\.png$/.test(r.folderLink), r.folderLink);
  check('sharing off refuses with a hint', /Sharing is off/.test(r.offErr), r.offErr);
  check('share uploads through main with progress', /\/s\/[\w-]+\.png$/.test(r.share) && r.progress === 1, `${r.share} progress=${r.progress}`);
} else {
  check('no Link: settings have no share destination', r.settingsHaveShare === false);
  check('no Link: main process has no share handler', /No handler registered/.test(r.shareCall), r.shareCall);
}
check('save writes into Cast folder mirror', r.saved === '/tmp/cast-pkg-test/Training/Test export.txt' && fs.readFileSync(r.saved, 'utf8') === 'hello', r.saved);
check('hotkeys register', r.hotkeyOk === true, String(r.hotkeyOk));
await new Promise((res) => setTimeout(res, 1500));
const pinPage = ctx.pages().find((p) => p.url().includes('#/pin'));
check('pin opens its own always-on-top window', !!pinPage && await pinPage.locator('img[alt=Probe]').isVisible().catch(() => false));
await page.evaluate(() => { location.hash = '/record'; });
await page.waitForSelector('text=New recording');
check('recorder shows built-in telemetry', await page.locator('text=Built in').isVisible());
check('no browser pop-out option in desktop', !(await page.locator('text=Floating controls on start').isVisible()));
// Floating HUD: main process opens it on 'countdown'; it mirrors state and sends commands back over BroadcastChannel.
await page.evaluate(() => {
  window.__hudCmds = [];
  const ch = new BroadcastChannel('cast-hud');
  ch.onmessage = (e) => { if (e.data?.cmd) window.__hudCmds.push(e.data.cmd); };
  window.__hudCh = ch;
  window.castDesktop.recordingState({ phase: 'countdown', region: null });
});
let hud;
for (let i = 0; i < 20 && !hud; i++) { await new Promise((r) => setTimeout(r, 300)); hud = ctx.pages().find((p) => p.url().includes('#/hud')); }
check('HUD window opens when recording starts', !!hud);
if (hud) {
  await hud.waitForLoadState();
  // the live recorder also broadcasts state, so re-post until our fake 1:05 sticks
  for (let i = 0; i < 25 && !(await hud.locator('text=1:05').isVisible()); i++) {
    await page.evaluate(() => window.__hudCh.postMessage({ phase: 'recording', elapsed: 65, count: 0, clicks: 3, mic: 0.5 }));
    await new Promise((r) => setTimeout(r, 200));
  }
  check('HUD shows the live timer', await hud.locator('text=1:05').isVisible());
  await hud.getByRole('button', { name: /Stop/ }).click();
  await new Promise((r) => setTimeout(r, 500));
  check('HUD Stop reaches the recorder', (await page.evaluate(() => window.__hudCmds)).includes('stop'));
}
await page.evaluate(() => window.castDesktop.recordingState({ phase: 'idle' }));
await new Promise((r) => setTimeout(r, 800));
check('HUD closes when recording ends', !ctx.pages().some((p) => p.url().includes('#/hud')));
await page.evaluate(() => { location.hash = '/'; });
await page.getByRole('button', { name: 'Settings' }).click();
await page.waitForSelector('text=Global hotkeys');
check('settings dialog', await page.locator('text=Start Cast on system startup').isVisible());
await page.screenshot({ path: out + '/pkg-settings.png' });
// Region overlay closed from outside (Alt+F4, display unplugged) used to crash the main process.
const pick = page.evaluate(async () => window.castDesktop.pickRegion(await window.castDesktop.cursorDisplayId(), null)).catch((e) => ({ error: e.message }));
let ov;
for (let i = 0; i < 30 && !ov; i++) {
  await new Promise((r) => setTimeout(r, 300));
  ov = ctx.pages().find((p) => p.url().includes('#/overlay'));
  if (!ov && await Promise.race([pick.then((v) => v?.error), new Promise((r) => setTimeout(() => r(null), 10))])) break;
}
const early = await Promise.race([pick, new Promise((r) => setTimeout(() => r(undefined), 10))]);
if (early?.error && /No screen could be captured/.test(early.error)) {
  console.log('SKIP region overlay close (headless host has no screen to capture)');
} else {
  check('region overlay opens', !!ov);
  if (ov) await ov.close();
  const picked = await Promise.race([pick, new Promise((r) => setTimeout(() => r('timeout'), 5000))]);
  check('closing the overlay cancels cleanly', picked === null, JSON.stringify(picked));
}
await new Promise((r) => setTimeout(r, 500));
const castLog = path.join(ud, 'cast.log');
check('no main-process errors', !fs.existsSync(castLog) && !/Uncaught|Object has been destroyed/.test(log), fs.existsSync(castLog) ? fs.readFileSync(castLog, 'utf8').slice(0, 300) : '');

// Settings → Share links
if (!link) {
  check('no Link: settings show no share section', !(await page.getByText('Share links', { exact: false }).isVisible()));
} else {
await page.getByRole('radio', { name: 'SFTP' }).click();
await page.getByText('Remote folder', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
check('settings offers SFTP destination', await page.getByText('Remote folder', { exact: true }).isVisible());
await page.getByRole('radio', { name: 'Folder / cloud drive' }).click();
await page.locator('text=Public link prefix (optional)').waitFor({ timeout: 3000 }).catch(() => {});
check('settings offers folder / cloud drive destination', await page.locator('text=Public link prefix (optional)').isVisible());
}
await page.keyboard.press('Escape');
await page.mouse.click(5, 300);
await page.waitForTimeout(300);

// New folder uses an in-app dialog (window.prompt does nothing in the desktop app)
await page.getByRole('button', { name: 'New folder' }).click();
const dlg = page.getByRole('dialog', { name: 'New folder' });
await dlg.waitFor({ timeout: 3000 }).catch(() => {});
check('New folder opens a dialog', await dlg.isVisible());
if (await dlg.isVisible()) {
  await dlg.locator('input').fill('Onboarding');
  await dlg.getByRole('button', { name: 'Create' }).click();
  await page.waitForTimeout(500);
}
check('folder is created', await page.locator('nav[aria-label=Folders]').getByText('Onboarding').isVisible());

// About: ACEEN policy + contact
await page.getByRole('button', { name: 'About Cast' }).click();
await page.waitForTimeout(300);
check('About shows ACEEN privacy and contact', await page.locator('a[href="mailto:support@aceen.com"]').isVisible() && await page.locator('a[href="https://aceen.com/privacy-policy/"]').isVisible());
await page.screenshot({ path: out + '/pkg-about.png' });
if (!link) check('no Link: About says nothing is uploaded', await page.getByText('Cast never uploads anything.').isVisible());

// ---- 1.1.2 additions
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
check('Esc closes a dialog', !(await page.getByText('Capture, polish, share.').isVisible()));
check('header shows the app version', await page.locator(`text=v${pkgVersion}`).first().isVisible(), pkgVersion);

// Timed screenshot: a countdown window appears and resolves
const cdP = page.evaluate(() => window.castDesktop.countdown(2));
await page.waitForTimeout(800);
check('screenshot countdown window opens', ctx.pages().some((p) => p.url().includes('#/countdown/2')));
check('countdown resolves when it reaches zero', (await cdP) === true);
await page.waitForTimeout(300);
check('countdown window closes', !ctx.pages().some((p) => p.url().includes('#/countdown')));

// Recording with the webcam on: a floating self-view appears, and goes away afterwards
await page.evaluate(() => window.castDesktop.recordingState({ phase: 'recording', region: null, cam: { id: '', shape: 'circle' } }));
await page.waitForTimeout(1500);
check('webcam bubble shows while recording', ctx.pages().some((p) => p.url().includes('#/cam/circle')));
await page.evaluate(() => window.castDesktop.recordingState({ phase: 'idle' }));
await page.waitForTimeout(800);
check('webcam bubble closes when recording ends', !ctx.pages().some((p) => p.url().includes('#/cam/')));

// Closing to the tray leaves the recorder (camera/mic off)
await page.evaluate(() => { location.hash = '/record'; });
await page.waitForTimeout(500);
await page.evaluate(() => window.castDesktop.window('close'));
await page.waitForTimeout(800);
check('closing to tray leaves the recorder', !(await page.evaluate(() => location.hash)).startsWith('#/record'), await page.evaluate(() => location.hash));
await page.evaluate(() => window.castDesktop.window('show'));

// Library: sort, pages, bulk select / move / delete (30 seeded screenshots)
await page.evaluate(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('cast-by-aceen', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  await new Promise((res) => {
    const t = db.transaction(['items', 'blobs'], 'readwrite');
    for (let i = 1; i <= 30; i++) {
      const id = `seed${i}`;
      t.objectStore('items').put({ id, kind: 'screenshot', folder: 'Cast/Recent', name: `Shot ${String(i).padStart(2, '0')}`, createdAt: 1700000000000 + i * 1000, width: 10, height: 10, thumb: '' });
      t.objectStore('blobs').put(new Blob([new Uint8Array(i * 100)]), `${id}:image`);
    }
    t.oncomplete = res;
  });
  location.hash = '/';
});
await page.reload();
await page.waitForSelector('nav[aria-label=Folders]', { timeout: 20000 });
await page.waitForTimeout(800);
await page.locator('nav[aria-label=Folders]').getByRole('button', { name: /^Recent/ }).click();
await page.waitForTimeout(400);
check('library shows the first page', await page.getByText('1–24 of 30').isVisible());
await page.getByRole('button', { name: 'Next page' }).click();
check('next page', await page.getByText('25–30 of 30').isVisible());
await page.getByLabel('Sort by').selectOption('az');
await page.waitForTimeout(300);
const firstName = async () => (await page.locator('main p.truncate.text-sm').first().textContent())?.trim();
check('sort by name A–Z (back on page 1)', (await firstName()) === 'Shot 01' && await page.getByText('1–24 of 30').isVisible(), await firstName());
await page.getByLabel('Sort by').selectOption('big');
await page.waitForTimeout(300);
check('sort by size, largest first', (await firstName()) === 'Shot 30', await firstName());
await page.getByLabel('Sort by').selectOption('new');
await page.waitForTimeout(300);
await page.getByRole('checkbox', { name: 'Select Shot 30' }).click();
await page.getByRole('checkbox', { name: 'Select Shot 27' }).click({ modifiers: ['Shift'] });
check('shift-click selects a range', await page.getByText('4 selected').isVisible());
await page.getByRole('button', { name: 'Move to…' }).click();
await page.getByRole('menuitem', { name: 'Onboarding' }).click();
await page.waitForTimeout(500);
check('bulk move to a folder', await page.getByText('1–24 of 26').isVisible() && /Onboarding\s*4/.test(await page.locator('nav[aria-label=Folders]').getByRole('button', { name: /^Onboarding/ }).textContent()));
await page.getByRole('checkbox', { name: 'Select Shot 26' }).click();
await page.getByRole('checkbox', { name: 'Select Shot 25' }).click();
await page.getByRole('toolbar', { name: 'Selected items' }).getByRole('button', { name: 'Delete' }).click();
await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
await page.waitForTimeout(600);
check('bulk delete', await page.getByText('1–24 of 24').isVisible());
await page.screenshot({ path: out + '/pkg-library.png' });

check('no page errors', errors.length === 0, errors.join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} packaged checks passed`);
await browser.close().catch(() => {});
proc.kill('SIGKILL');
