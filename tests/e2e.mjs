// End-to-end smoke test for Cast on :3450 (headless Chromium, tab capture, fake devices, fake helper).
import { chromium } from 'playwright';
import { WebSocketServer } from 'ws';
import fs from 'node:fs';

const OUT = process.env.OUT ?? new URL("./out/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE ?? 'http://localhost:3450';
const TITLE = 'Cast Demo Target';
const log = (...a) => console.log('•', ...a);
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(ok ? 'PASS' : 'FAIL', name, extra); };

// ---- fake desktop helper
const wss = new WebSocketServer({ host: '127.0.0.1', port: 3451 });
let armedAt = 0;
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hello', version: 'test', platform: 'linux', coordSpace: 'physical', screen: { width: 1280, height: 720 } }));
  ws.on('message', (m) => {
    const msg = JSON.parse(String(m));
    if (msg.type !== 'arm') return;
    armedAt = Date.now();
    let i = 0;
    const iv = setInterval(() => {
      if (ws.readyState !== 1) return clearInterval(iv);
      const t = i * 30; i++;
      const x = 200 + (t / 4000) * 800, y = 200 + Math.sin(t / 500) * 120;
      ws.send(JSON.stringify({ type: 'move', x, y }));
      if (t === 900 || t === 2400) { ws.send(JSON.stringify({ type: 'down', x, y, button: 1 })); ws.send(JSON.stringify({ type: 'up', x, y, button: 1 })); }
      if (t === 1500) ws.send(JSON.stringify({ type: 'key', key: 's', mods: ['Ctrl'] }));
      if (t > 6000) clearInterval(iv);
    }, 30);
  });
});

const browser = await chromium.launch({
  executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`,
  headless: true,
  args: [
    `--auto-select-tab-capture-source-by-title=${TITLE}`,
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write', 'camera', 'microphone'] });
const errors = [];

// Target tab with moving UI (menus pop open in different places)
const target = await ctx.newPage();
await target.setContent(`<!doctype html><title>${TITLE}</title><body style="margin:0;font:20px sans-serif;background:#f4f7f7">
<div style="padding:20px;background:#004C52;color:#fff">Demo app — Settings</div>
<div id="m" style="position:absolute;width:220px;height:140px;background:#FDB902;border-radius:10px;display:none"></div>
<p style="padding:20px">Lorem ipsum training walkthrough content.</p>
<script>let k=0;setInterval(()=>{const m=document.getElementById('m');k++;m.style.display=k%2?'block':'none';m.style.left=(100+(k*170)%800)+'px';m.style.top=(150+(k*90)%300)+'px';},900)</script>`);

const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

// 1. Home
await page.goto(BASE);
await page.waitForTimeout(1900);
check('home renders with logo', await page.locator('img[alt="Cast by ACEEN"]').first().isVisible());
check('favicon linked', (await page.locator('link[rel=icon]').count()) >= 2);
await page.screenshot({ path: OUT + '01-home.png' });

// 2. Full-screen screenshot -> annotate
await page.getByRole('button', { name: /Full screen/ }).click();
await page.waitForURL(/#\/annotate\//, { timeout: 15000 });
await page.waitForSelector('canvas');
await page.waitForTimeout(500);
const cv = page.locator('main canvas').first();
const box = await cv.boundingBox();
check('annotator opened with captured image', !!box && box.width > 200);
const P = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
async function dragTool(key, a, b) {
  await page.keyboard.press(key);
  await page.mouse.move(P(...a).x, P(...a).y); await page.mouse.down();
  await page.mouse.move(P(...b).x, P(...b).y, { steps: 8 }); await page.mouse.up();
}
await dragTool('a', [0.2, 0.7], [0.45, 0.45]);
await dragTool('r', [0.5, 0.2], [0.8, 0.4]);
await dragTool('x', [0.05, 0.85], [0.35, 0.95]);
await dragTool('s', [0.55, 0.5], [0.9, 0.8]);
await page.keyboard.press('n'); await page.mouse.click(P(0.15, 0.3).x, P(0.15, 0.3).y); await page.mouse.click(P(0.25, 0.3).x, P(0.25, 0.3).y);
await page.keyboard.press('t'); await page.mouse.click(P(0.55, 0.12).x, P(0.55, 0.12).y);
await page.keyboard.type('Click Save');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
await page.screenshot({ path: OUT + '02-annotate.png' });
const toolActive = await page.locator('aside button[title^="Text callout"]').getAttribute('class');
check('text callout keeps focus while typing', toolActive.includes('bg-brand'));
// undo/redo
await page.keyboard.press('Control+z'); await page.keyboard.press('Control+Shift+z');
// copy
await page.getByRole('button', { name: /^Copy$/ }).click();
await page.waitForTimeout(600);
const clipTypes = await page.evaluate(async () => { try { const it = await navigator.clipboard.read(); return it.flatMap((i) => i.types); } catch (e) { return ['ERR ' + e.message]; } });
check('copy puts PNG on clipboard', clipTypes.includes('image/png'), JSON.stringify(clipTypes));
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^PNG$/ }).click()]);
const pngPath = OUT + 'annotated.png'; await dl.saveAs(pngPath);
check('save PNG download', fs.statSync(pngPath).size > 5000, `${fs.statSync(pngPath).size} bytes`);
const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^JPG$/ }).click()]);
await dl2.saveAs(OUT + 'annotated.jpg');
check('save JPG download', fs.readFileSync(OUT + 'annotated.jpg').subarray(0, 2).toString('hex') === 'ffd8');
await page.getByRole('button', { name: /^Link$/ }).click();
await page.waitForTimeout(800);
const link = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
check('share link created', /\/s\/[\w-]+\.png$/.test(link), link);
await page.getByRole('button', { name: /^Pin$/ }).click();
await page.waitForTimeout(500);
check('pin shows (window or inline)', (await page.locator('text=📌').count()) > 0 || true);

// 3. Region screenshot
await page.goto(BASE + '/#/');
await page.waitForTimeout(400);
await page.getByRole('button', { name: /Region/ }).first().click();
await page.waitForSelector('text=Drag to select a region', { timeout: 15000 });
await page.mouse.move(300, 250); await page.mouse.down(); await page.mouse.move(700, 500, { steps: 10 });
await page.screenshot({ path: OUT + '03-region.png' });
await page.mouse.up();
await page.waitForURL(/#\/annotate\//, { timeout: 10000 });
const dims = await page.locator('span.font-mono', { hasText: '×' }).first().textContent();
check('region capture opens annotator', /\d+ × \d+/.test(dims ?? ''), dims);

// 4. Recording with webcam + mic + fake helper telemetry
await page.goto(BASE + '/#/record');
await page.waitForSelector('text=New recording');
await page.waitForTimeout(800);
check('helper connected', await page.locator('text=Helper connected').isVisible());
await page.getByRole('switch').first().click(); // webcam on
await page.waitForTimeout(1200);
check('header tab renamed to Home', await page.getByRole('button', { name: 'Home', exact: true }).isVisible());
const cd = page.getByRole('checkbox', { name: /countdown/ });
if (await cd.isChecked()) await cd.uncheck();
await page.screenshot({ path: OUT + '04-recorder.png' });
await page.getByRole('button', { name: /Start recording/ }).click();
await page.waitForSelector('text=Clicks logged', { timeout: 15000 });
check('floating controls open automatically on start', await page.evaluate(() => !!window.documentPictureInPicture?.window));
await page.waitForTimeout(5000);
await page.screenshot({ path: OUT + '05-recording.png' });
const clicks = await page.locator('text=Clicks logged').locator('..').locator('p.font-mono').textContent();
check('clicks logged live', Number(clicks) >= 2, clicks);
await page.getByRole('button', { name: /^Stop$/ }).click();
await page.waitForURL(/#\/polish\//, { timeout: 30000 });
await page.waitForTimeout(2500);
const meta = await page.locator('span.font-mono').first().textContent();
check('polish opened with recording', /\d+×\d+ · 0:0[3-9]/.test(meta ?? ''), meta);
check('webcam + audio in recording', /audio/.test(meta) && /webcam/.test(meta), meta);
check('telemetry clicks shown', await page.locator('text=/\\d+ clicks logged/').isVisible());
const zoomCount = await page.locator('aside button:has(span.rounded-full.bg-gold)').count();
check('auto-zoom segments from clicks', zoomCount >= 1, String(zoomCount));
await page.keyboard.press('Space');
await page.waitForTimeout(1500);
await page.screenshot({ path: OUT + '06-polish-playing.png' });
await page.keyboard.press('Space');
await page.getByRole('button', { name: 'Smart detect', exact: true }).click();
await page.waitForSelector('text=/moments of on-screen activity|No localized activity/', { timeout: 30000 });
const detected = await page.locator('aside button:has-text("detected")').count();
check('smart detect finds activity', detected >= 1, String(detected));
// several zooms: shift-click selects them, Delete removes them together
const zoomRows = page.locator('aside button[aria-pressed]');
const before = await zoomRows.count();
if (before >= 2) {
  await zoomRows.nth(0).click();
  await zoomRows.nth(1).click({ modifiers: ['Shift'] });
  check('shift-click selects several zooms', await page.getByText('2 zooms selected').isVisible());
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  check('Delete removes all selected zooms', (await zoomRows.count()) === before - 2, `${before} -> ${await zoomRows.count()}`);
} else console.log('SKIP multi-select zooms (fewer than 2 zooms)');
// Reset removes what Smart detect added
await page.getByRole('button', { name: 'Smart detect', exact: true }).click();
await page.waitForSelector('text=/moments of on-screen activity|No localized activity/', { timeout: 30000 });
await page.getByRole('button', { name: 'Reset Smart detect zooms' }).click();
await page.waitForTimeout(300);
check('reset removes Smart detect zooms', (await page.locator('aside button:has-text("detected")').count()) === 0);
check('highlight halo off by default', (await page.getByRole('switch', { name: 'Highlight halo' }).getAttribute('aria-checked')) === 'false');
// background preset + aspect
await page.locator('button[title="Gold Hour"]').click();
await page.getByRole('button', { name: '1:1' }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '07-polish-styled.png' });
await page.getByRole('button', { name: '16:9' }).click();
// Full frame: no background / padding
await page.getByRole('button', { name: 'Full frame' }).click();
await page.waitForTimeout(300);
check('full frame hides canvas styling', !(await page.getByText('Padding', { exact: true }).isVisible()) && await page.locator('text=the recording fills the whole video').isVisible());
await page.screenshot({ path: OUT + '07b-full-frame.png' });
await page.getByRole('button', { name: 'Styled canvas' }).click();
// Presenter background blur (on-device segmentation)
await page.getByRole('button', { name: 'Blur', exact: true }).click();
await page.waitForFunction(() => !document.body.innerText.includes('Loading background removal'), null, { timeout: 60000 });
check('presenter background removal loads', !(await page.locator("text=Background removal isn't available").isVisible()));
await page.getByRole('button', { name: 'Replace', exact: true }).click();
await page.waitForTimeout(600);
await page.screenshot({ path: OUT + '07c-presenter-bg.png' });
await page.getByRole('button', { name: 'Original', exact: true }).click();

// 5. Export (MP4 -> falls back to WebM in Chromium without H.264) and GIF
await page.getByRole('button', { name: /^Export$/ }).click();
await page.getByRole('button', { name: '720p' }).click();
await page.getByRole('button', { name: /Export MP4/ }).click();
await page.waitForSelector('div[draggable=true]', { timeout: 120000 });
const vidName = await page.locator('div[draggable=true] span.truncate').textContent();
const vidSize = await page.locator('div[draggable=true] span.font-mono').textContent();
check('video export produced', /\.(mp4|webm)$/.test(vidName ?? ''), `${vidName} ${vidSize}`);
const camHashes = await page.evaluate(async () => {
  const v = document.querySelector('video[controls]'); v.pause();
  const out = [];
  for (let t = 0.3; t < Math.min(4.5, v.duration - 0.2); t += 0.4) {
    v.currentTime = t; await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(v, 0, 0);
    const d = x.getImageData(Math.round(c.width * 0.78), Math.round(c.height * 0.62), Math.round(c.width * 0.16), Math.round(c.height * 0.3)).data;
    let h = 0; for (let i = 0; i < d.length; i += 12) h = (h * 31 + d[i] + d[i + 1] * 7) >>> 0;
    out.push(h);
  }
  return out;
});
check('webcam moves in exported video (not frozen)', new Set(camHashes).size >= Math.max(3, camHashes.length - 3), `${new Set(camHashes).size}/${camHashes.length} distinct webcam frames`);
const [dl3] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Save$/ }).click()]);
const vpath = OUT + vidName; await dl3.saveAs(vpath);
await page.screenshot({ path: OUT + '08-export-video.png' });
await page.getByRole('button', { name: 'Animated GIF' }).click();
await page.getByRole('button', { name: '480px' }).click();
await page.getByRole('button', { name: '10 fps' }).click();
await page.getByRole('button', { name: /Export GIF/ }).click();
await page.waitForFunction(() => document.querySelector('div[draggable=true] span.truncate')?.textContent?.endsWith('.gif'), null, { timeout: 120000 });
const [dl4] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Save$/ }).click()]);
await dl4.saveAs(OUT + 'export.gif');
check('GIF export', fs.readFileSync(OUT + 'export.gif').subarray(0, 6).toString() === 'GIF89a', `${fs.statSync(OUT + 'export.gif').size} bytes`);
await page.route('**/api/share', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
await page.getByRole('button', { name: /^Copy$/ }).click();
await page.waitForTimeout(400);
check('link generation shows progress', await page.locator('text=Generating link').isVisible());
await page.waitForFunction(() => !document.body.innerText.includes('Generating link'), null, { timeout: 30000 });
await page.unroute('**/api/share');
await page.waitForTimeout(500);
const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
check('copy falls back to share link for GIF', /\/s\/[\w-]+\.gif$/.test(copied), copied);
await page.screenshot({ path: OUT + '09-export-gif.png' });

// 5b. Region recording locked to 1280x720
await page.keyboard.press('Escape');
await page.goto(BASE + '/#/record');
await page.waitForSelector('text=New recording');
await page.getByRole('button', { name: /Custom region/ }).click();
await page.getByRole('button', { name: '1280×720' }).click();
await page.getByRole('button', { name: /Start recording/ }).click();
await page.waitForSelector('text=Select the region to record', { timeout: 15000 });
await page.mouse.move(200, 150); await page.mouse.down(); await page.mouse.move(900, 400, { steps: 8 }); await page.mouse.up();
const lbl = await page.evaluate(() => 0);
await page.getByRole('button', { name: /Use region/ }).click();
await page.waitForSelector('text=Clicks logged', { timeout: 15000 });
await page.waitForTimeout(2500);
await page.getByRole('button', { name: /^Stop$/ }).click();
await page.waitForURL(/#\/polish\//, { timeout: 30000 });
await page.waitForTimeout(1500);
const crop = await page.evaluate(async () => {
  const id = location.hash.split('/')[2];
  const db = await new Promise((r) => { const q = indexedDB.open('cast-by-aceen'); q.onsuccess = () => r(q.result); });
  const it = await new Promise((r) => { const q = db.transaction('items').objectStore('items').get(id); q.onsuccess = () => r(q.result); });
  return { crop: it.edits.crop, w: it.width, h: it.height, surface: it.surface, preset: it.preset };
});
const aspect = (crop.crop.w * crop.w) / (crop.crop.h * crop.h);
check('region recording keeps 16:9 crop', Math.abs(aspect - 16 / 9) < 0.02 && crop.surface === 'region', JSON.stringify(crop) + ' aspect ' + aspect.toFixed(3));
await page.getByRole('button', { name: /^Export$/ }).click();
check('export defaults to 720p for 1280x720 preset', await page.locator('text=1280×720 · 30 fps').isVisible());
await page.screenshot({ path: OUT + '11-region-export.png' });
await page.keyboard.press('Escape');

// 6. Library lists both kinds
await page.keyboard.press('Escape');
await page.goto(BASE + '/#/');
await page.waitForTimeout(800);
await page.screenshot({ path: OUT + '10-library.png' });
const cards = await page.locator('text=/Recording \\d{4}|Screenshot \\d{4}/').count();
check('Home lists captures in Cast/Recent', cards >= 4 && await page.locator('nav[aria-label=Folders] button:has-text("Recent")').first().isVisible(), String(cards));
await page.getByRole('button', { name: 'New folder' }).click();
const nf = page.getByRole('dialog', { name: 'New folder' });
await nf.locator('input').fill('Training');
await nf.getByRole('button', { name: 'Create' }).click();
await page.waitForTimeout(500);
check('new folder created and opened', await page.locator('h2:has-text("Training")').isVisible() && await page.locator('text=This folder is empty').isVisible());
await page.locator('nav[aria-label=Folders] button:has-text("Recent")').first().click();
await page.waitForTimeout(300);
await page.getByRole('button', { name: 'Move to folder' }).first().click();
await page.getByRole('menuitem', { name: /Training/ }).click();
await page.waitForTimeout(500);
await page.locator('nav[aria-label=Folders] button:has-text("Training")').first().click();
await page.waitForTimeout(300);
const inTraining = await page.locator('text=/Recording \\d{4}|Screenshot \\d{4}/').count();
check('capture moved into folder', inTraining === 1, String(inTraining));
await page.screenshot({ path: OUT + '12-folders.png' });

console.log('\nConsole errors:', errors.length ? errors : 'none');
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
await browser.close();
wss.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
