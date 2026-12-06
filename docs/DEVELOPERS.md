# Cast by ACEEN — developer notes

This page is for people who build Cast from source. The user guide is the [README](../README.md).

Screen recording, screenshot capture and lightweight visual polish for training, onboarding and product walkthroughs.

Cast ships as an **installed desktop app** (Windows installer; Linux AppImage; macOS build on a Mac) and, from the same code, as a **web app** served on port 3450. The desktop app is the main way to use it. It lives in the tray, answers global hotkeys, captures any screen or window without browser prompts, and keeps its controls out of the recording. The server remains useful for **share links** and for **hosting the installer download**.

## Features

- **Screenshots:** region (crosshair over a frozen desktop on every monitor, live W×H readout, pixel loupe with colour), full screen, or a single window, with an optional 3/5/10 s delay. You can also paste or drop an image. The quick editor has arrows, rectangles and ellipses, pen, highlighter, text callouts, numbered **step badges** in Cast gold, **pixelate/blur** redaction (the pixels are rewritten on export), and spotlight. Undo/redo and select/move/resize work on every annotation. From the editor you can **Copy**, **Save** PNG or JPG, **Pin** it on top of the desktop, or get a **Link**. After a capture, the desktop app can copy, open the editor, and/or save automatically.
- **Recording:** entire screen, an application window, or a custom region drawn on the real desktop. Resolution can be native, 1920×1080 or 1280×720 (a region locks to 16:9 when you pick a preset), at 30 or 60 fps. Microphone and **system audio** (Windows loopback in the desktop app) each have their own toggle and live meter. The webcam bubble (circle, squircle or rounded) is recorded separately, so you can move and resize it afterwards. There's a countdown and pause/resume. **Floating controls open automatically** when recording starts: in the desktop app they're a small always-on-top bar that is hidden from the capture; in the browser they're a pop-out window. In the desktop app, a dashed frame marks the region being recorded.
- **Telemetry:** the cursor path, clicks and keyboard shortcuts are logged with timestamps. This is built into the desktop app; in the browser it needs the optional helper.
- **Zero-effort polish:** spring-smoothed **auto-zoom on clicks** (1.2×–2.0×; each zoom point can be toggled, retimed, rescaled or refocused). **Smart detect** places zooms from on-screen activity. You also get cursor smoothing, scale, halo and click ripples. The **styled canvas** offers padding, rounded corners, shadow, a glass edge, brand gradients or solids, a custom colour or an image, at Auto, 16:9, 9:16, 1:1 or 4:3. **Full frame** removes the canvas entirely so the recording fills the whole video. The webcam has a **presenter background** option: original, blur, or replace with any preset, colour or image. This uses on-device person segmentation (a 250 KB model, no cloud). The webcam ring colour is adjustable. There's a keystroke HUD and **start/end trim** (no multi-track editing).
- **Export:** **MP4 (H.264 + AAC)** at 720p, 1080p or 4K and 30 or 60 fps, or an **animated GIF** at 480–960 px and 10–20 fps. Then **Copy**, **Save**, **Link** (with an upload progress bar), or drag the file chip into a chat. The desktop app copies the actual **file** to the clipboard, so pasting into a chat app, mail or Explorer attaches it.
- **Home:** every capture is kept in a local library organised in **folders**. New captures land in **Cast/Recent** by default. You can create, rename and delete folders, move captures by dragging a card onto a folder or with the card's *Move* button, and star any folder to make it the default. In the desktop app, saved files mirror the same folders under the Cast folder on disk (default `Documents/Cast/<folder>`).

Media is processed on the device. In the web app, nothing leaves it unless you click **Link**, which sends the file to the share destination *you* picked in Settings. The 1.1.2 desktop release has no Link at all.

## Desktop app

### Install

Run `Cast-Setup-1.1.2.exe` (the current release; see *Release builds* below). It installs per-user, with no admin rights needed, and adds Start-menu and desktop shortcuts. A self-hosted Cast web server shows a **Get the desktop app** button (top bar and Home) listing every installer the server hosts, with the visitor's OS first; it downloads in resumable chunks with a progress bar (`GET /api/downloads`, `GET /download/<file>`).

The installer is not code-signed yet, so Windows SmartScreen will say "Windows protected your PC". Click **More info → Run anyway**. Signing it with an ACEEN code-signing certificate (set `CSC_LINK`/`CSC_KEY_PASSWORD` before `npm run dist:win`) removes that warning.

### Default hotkeys

You can change them in **Settings**.

| Action | Hotkey |
|---|---|
| Region screenshot | Alt+Shift+S |
| Full-screen screenshot (monitor under the cursor) | Alt+Shift+F |
| Window screenshot | Alt+Shift+W |
| Start / stop recording (display under the cursor) | Alt+Shift+R |
| Pause / resume (only while recording) | Alt+Shift+P |
| Mark a zoom point (only while recording) | Alt+Shift+Z |

If another app already holds a hotkey, Cast says so and opens Settings.

### Settings

- **After a screenshot:** copy to clipboard, open the editor, save a PNG.
- **Cast folder on disk.**
- **Share links:** each person picks where **Link** sends files. A fresh install has sharing **off**, and no server address is built into the installer.
  - **Folder / cloud drive:** copies the file into any folder. Cast detects common cloud-drive sync folders, so the file syncs from there. Add an optional *public link prefix* if the folder is on the web; Cast then copies a link. Without one, Cast copies the file's location.
  - **SFTP:** for example a hosted file-transfer service or your own host. Enter the host, port, user, and a password or private key, plus a remote folder and an optional public link prefix. The password is encrypted by the operating system (DPAPI on Windows) and never shown to the UI again.
  - **Cast server:** a Cast server's address. Self-signed certificates are accepted only for private-network addresses.
  - **Test** checks the destination before you rely on it.
- **Keep running in the tray when closed.**
- **Start Cast on system startup:** starts hidden in the tray.

### Build the installers

```bash
npm install
```

npm 11 skips Electron's download script, so fetch the binary once:

```bash
node node_modules/electron/install.js
```

```bash
npm run dist:linux     # release/Cast-<version>-x86_64.AppImage (works on this host)
```

```bash
npm run dist:mac       # on a Mac only
```

Windows works from Linux or macOS too:

```bash
npm run dist:win    # release/Cast-Setup-<version>.exe
```

No system Wine is needed. `build/after-pack.cjs` stamps the Cast icon and version info into `Cast.exe` with a pure-JS PE editor, and `scripts/build-desktop.cjs` has electron-builder extract the NSIS uninstaller with its built-in pure-JS reader instead of running it under Wine. Setting `CAST_SHARE_SERVER` before building presets a Cast server for an in-house build. Leave it unset for installers you give to people outside your network.

### Release builds

The installer handed out today is **1.1.2**: every fix made after 1.1.0, with the **Link** feature left out (no share code, no file-transfer library, no Link buttons or share settings). It is built from the same source with a switch:

```bash
npm run dist:win:nolink     # release/Cast-Setup-1.1.2.exe
```

```bash
npm run dist:linux:nolink   # release/Cast-1.1.2-x86_64.AppImage
```

`CAST_LINK=0` writes `"link": false` into `electron/defaults.json` and drops the library from the package; `CAST_VERSION` stamps the version. A plain `npm run dist:win` builds the full app (version from `package.json`, with Link). The installers are not code-signed.

Installers land in `release/`, which is exactly where the web server looks for downloads (`DOWNLOADS_DIR`). Every file there named `Cast-*.exe|AppImage|dmg|…` is offered, so keep only the release you want people to get.

For development, `npm run app` builds the UI and opens it in Electron. `npm run app:dev` points Electron at the Vite dev server on :3450 for hot reload.

## Web app and server

Requirements: Node 20+.

```bash
npm install
npm run build
npm start            # serves dist/ + API on 0.0.0.0:${PORT:-3450}
```

Browsers only allow screen capture in a **secure context**. `npm start` serves **HTTP and HTTPS on the same port**: it reads the first byte of each connection to tell them apart. Run `npm run cert` to create a self-signed certificate for localhost and every local IP, then open **https://<server-address>:3450** and accept it once.

To keep it running, use any process manager (for example a systemd user service that runs `npm start` in this folder), and rebuild with `npm run build` before restarting it.

### Browser telemetry helper

A browser can't see the pointer outside its own tab, so the web app uses the small `helper/` companion (uiohook-napi + ws on `ws://127.0.0.1:3451`) on the computer being recorded. The desktop app doesn't need it.

```bash
cd helper && npm install && npm start
```

## Architecture

```
electron/main.cjs    desktop shell: cast:// scheme, tray, global hotkeys, source picker + loopback audio,
                     region overlays (one per display), HUD + region frame (hidden from capture),
                     telemetry (cursor poll + uiohook), file clipboard, save, share upload, pins, settings
electron/share.cjs   share destinations: off, folder / cloud drive, SFTP, Cast server
electron/preload.cjs window.castDesktop bridge (typed in src/lib/desktop.ts)
server/index.mjs     web server: static dist/, HTTP+HTTPS on one port, security headers
server/api.mjs       /api/health, POST /api/share → /s/<id>.<ext> (TTL sweep), /api/downloads, /download/<installer>
helper/              browser-only telemetry companion
src/lib/render.ts    the compositor: one renderFrame() used by the live preview AND every exporter
src/lib/camfx.ts     presenter background (person segmentation + blur/replace)
src/lib/export.ts    MP4 (H.264, AAC with WASM fallback) and GIF; sequential webcam reader
src/lib/motion.ts    click→zoom segments, spring-smoothed zoom & cursor tracks, keystroke badges
src/lib/db.ts        IndexedDB library + folders
src/components/      Home (folders), RegionSelector, Annotator, Recorder, Polish, ExportPanel,
                     SourcePicker, Hud, DesktopViews (overlay, pin), Settings
```

The brand palette is defined in `src/index.css` (`@theme`) and `src/lib/brand.ts`:

| Token | Hex | Source |
|---|---|---|
| `brand` (primary) | `#004C52` | icon field (`theme-color` #004B49) |
| `ink` | `#01544B` | wordmark |
| `gold` (accent) | `#FDB902` | camera body; focus rings, step badges, ripples |
| `rec` | `#F80001` | record dot |
| `paper` | `#F8F8F8` | logo background |

## Configuration

**Server:**

- `PORT` (default 3450)
- `HOST` (default 0.0.0.0)
- `DATA_DIR` (share files)
- `SHARE_TTL_HOURS` (default 72)
- `SHARE_MAX_MB` (default 1024)
- `TLS_CERT` / `TLS_KEY`
- `DOWNLOADS_DIR` (default `./release`)

**Desktop:** `CAST_SHARE_SERVER` at build time presets a Cast server as the share destination (in-house builds only). Main-process errors go to `cast.log` in the app's user-data folder.

## Tests

- `tests/e2e.mjs` drives headless Chromium against the running server (35 checks, including multi-select zoom delete, Smart detect reset and the halo default). It uses tab capture, a fake camera and mic, and a fake telemetry helper, and covers:
  - screenshots and every annotation tool
  - copy, save, share and pin
  - recording with webcam, audio and click logging
  - the auto-opening floating controls
  - auto-zoom and Smart detect
  - full frame and the presenter background
  - MP4 and GIF export, including a check that the **webcam moves in the exported video**
  - link-generation progress
  - region recording
  - Home folders (create and move)
- `tests/desktop.mjs` launches the **packaged** app headless and drives it over the DevTools protocol (37 checks on a build without Link; the share checks replace the no-Link ones on a full build):
  - `cast://` loading
  - the bridge
  - save into the folder mirror
  - share upload with progress
  - hotkey registration
  - pin window
  - recorder
  - settings
  - the floating HUD: it opens on record, shows the live timer, its Stop reaches the recorder, and it closes afterwards
  - share destinations (off by default, folder with and without a link prefix), the in-app New folder dialog, About contact details, and no main-process errors
  - screenshot countdown window, the floating webcam self-view while recording, leaving the recorder when closed to the tray, Esc closing dialogs, the version label
  - library sorting, pages, Shift-click range selection, bulk move and bulk delete

```bash
npm i --no-save playwright ws && node tests/e2e.mjs
```

```bash
EXPECT_VERSION=1.1.2 node tests/desktop.mjs release/linux-unpacked/cast    # EXPECT_VERSION for stamped builds; a full build needs the server on :3450
```

## Known limits

- The installer is unsigned (see SmartScreen above).
- **System audio** in the desktop app uses Windows loopback. On macOS and Linux, record the microphone, or route system audio through a virtual device.
- Telemetry maps to the recorded **display**, not to single-window recordings. Use Smart detect or manual zoom points for those.
- The system cursor is part of the captured video. The drawn Cast pointer is meant for helper-based browser recordings with the cursor hidden.
- In the **browser**, MP4/GIF can't go on the clipboard (Cast copies a link instead), and global hotkeys need the helper.
- Presenter background removal needs WebGL or WASM. If it can't start, Cast shows a notice and keeps the original background.
