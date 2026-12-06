<p align="center">
  <img src="public/cast-by-aceen-logo-transparent.png" alt="Cast by ACEEN" width="260">
</p>

<h3 align="center">Take screenshots and record your screen, then share a polished video or GIF.</h3>

<p align="center">
  <a href="https://github.com/wasiu-creator/cast-by-aceen/releases/download/v1.1.2/Cast-Setup-1.1.2.exe"><b>⬇ Download for Windows</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/wasiu-creator/cast-by-aceen/releases/download/v1.1.2/Cast-1.1.2-x86_64.AppImage"><b>⬇ Download for Linux</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/wasiu-creator/cast-by-aceen/releases/latest">All downloads</a>
  &nbsp;·&nbsp;
  <a href="https://wasiu-creator.github.io/cast-by-aceen/">Website</a>
</p>

<p align="center">
  <img src="docs/images/onboarding-sample.gif" alt="A 10-second onboarding walkthrough recorded with Cast: the video zooms in on each click and shows the presenter in a round bubble" width="640"><br>
  <sub>This GIF was made with Cast from a 10-second recording. Cast added the zooms, the background and the webcam bubble. Nobody edited it by hand.</sub>
</p>

---

## What is Cast?

Cast is a free app for your computer. It lets you:

- 📸 **Take a screenshot** of the whole screen, one window, or just the part you choose. Then add arrows, boxes, numbers and text, and hide private details.
- 🎥 **Record your screen**, with your voice and your webcam if you like.
- ✨ **Polish the video for you.** Cast zooms in where you click, adds a neat background and places your face in a round bubble.
- 📤 **Save it as a video (MP4) or an animated picture (GIF)**, ready for email, chat, slides or a training page.

Everything stays on your computer. Cast does not upload your screenshots or videos anywhere.

> **Who is this guide for?** Anyone. You don't need any technical knowledge. Follow the steps in order and look at the pictures.

### Contents

1. [Download and install](#1-download-and-install)
2. [A quick tour of Cast](#2-a-quick-tour-of-cast)
3. [Take a screenshot](#3-take-a-screenshot)
4. [Record your screen](#4-record-your-screen)
5. [Polish your video](#5-polish-your-video)
6. [Save it as a video or a GIF](#6-save-it-as-a-video-or-a-gif)
7. [Your library and folders](#7-your-library-and-folders)
8. [Settings](#8-settings)
9. [Keyboard shortcuts](#9-keyboard-shortcuts)
10. [Questions and problems](#10-questions-and-problems)

---

## 1. Download and install

| Your computer | Download | Size |
|---|---|---|
| **Windows 10 or 11** | [Cast-Setup-1.1.2.exe](https://github.com/wasiu-creator/cast-by-aceen/releases/download/v1.1.2/Cast-Setup-1.1.2.exe) | 115 MB |
| **Linux** (64-bit) | [Cast-1.1.2-x86_64.AppImage](https://github.com/wasiu-creator/cast-by-aceen/releases/download/v1.1.2/Cast-1.1.2-x86_64.AppImage) | 126 MB |
| **Mac** | Not available yet | |

### Install on Windows, step by step

1. **Click the Windows download link above.** Your browser saves the file to your **Downloads** folder.
2. **Open the file.** Click it in your browser's download list, or open **File Explorer → Downloads** and double-click **Cast-Setup-1.1.2**.
3. **If a blue box says "Windows protected your PC", that's expected.** Cast is new and doesn't have a paid publisher certificate yet, so Windows doesn't recognise it.
   - Click **More info**.
   - Click **Run anyway**.
4. **Follow the installer.** Click **Next**, then **Install**, then **Finish**. You don't need an administrator password.
5. **Cast opens.** You'll also find **Cast** on your desktop and in the Start menu.

> 💡 Cast keeps a small icon near the clock (bottom right of the screen, sometimes behind the **^** arrow). Click it any time to bring Cast back.

### Install with one line (optional)

If you prefer, one line can download and start the installer for you.

**Windows:**

1. Press the **Windows key**, type **PowerShell**, and press **Enter**.
2. Copy the line below, paste it into the blue window (right-click pastes), and press **Enter**.

```powershell
$f="$env:TEMP\Cast-Setup-1.1.2.exe"; Invoke-WebRequest "https://github.com/wasiu-creator/cast-by-aceen/releases/download/v1.1.2/Cast-Setup-1.1.2.exe" -OutFile $f; Start-Process $f
```

3. The installer opens. Carry on from step 3 of the Windows steps above.

**Linux** (paste into a Terminal):

```bash
curl -L -o ~/Cast.AppImage https://github.com/wasiu-creator/cast-by-aceen/releases/download/v1.1.2/Cast-1.1.2-x86_64.AppImage && chmod +x ~/Cast.AppImage && ~/Cast.AppImage
```

**Let your AI assistant do it.** If you use an AI assistant that can run commands on your computer, copy this sentence into it:

```text
Please install Cast by ACEEN on this computer. On Windows, download https://github.com/wasiu-creator/cast-by-aceen/releases/download/v1.1.2/Cast-Setup-1.1.2.exe to my temp folder and start it. On Linux, download https://github.com/wasiu-creator/cast-by-aceen/releases/download/v1.1.2/Cast-1.1.2-x86_64.AppImage to my home folder, make it executable and run it. Tell me before you run anything.
```

> Only download Cast from this page (**github.com/wasiu-creator/cast-by-aceen**). Then you know you have the real app.

### Install on Linux

1. Download the **AppImage** file from the table above.
2. Right-click the file → **Properties** → **Permissions** → tick **Allow executing file as program**.
3. Double-click the file to start Cast.

---

## 2. A quick tour of Cast

When Cast opens, you see the **Home** page.

<img src="docs/images/home.png" alt="Cast Home page" width="900">

| Where | What it does |
|---|---|
| **Home** (top left) | Your start page and your library of everything you've captured. |
| **Capture** | Takes you to the screenshot buttons. It stays highlighted while you draw on a screenshot. |
| **Record** | Sets up a new screen recording. |
| **New recording** (yellow button) | A quick way to the Record page. |
| **Screenshot** box (right) | Take a screenshot: **Region**, **Full screen** or **Window**. The small keys on each button are its keyboard shortcut. |
| **Now / 3s / 5s / 10s** | Wait a few seconds before the screenshot is taken. This gives you time to open a menu first. |
| **Drop an image here** | Drag in any picture (or paste one) to draw on it. |
| ⚙️ **gear icon** (top right) | Settings. |
| ⓘ **info icon** | About Cast and the version number. |

---

## 3. Take a screenshot

<img src="docs/images/howto-screenshot.gif" alt="Animation: take a full-screen screenshot, then add a box, numbers, an arrow, a note and a blur" width="900">

### Step 1: Choose what to capture

On the Home page, in the **Screenshot** box, click one of these:

- **Region:** you drag a box around the part you want.
- **Full screen:** captures the whole screen straight away.
- **Window:** you pick one app window from a list.

You don't need to open Cast first. From any app, press **Alt + Shift + S** for a region screenshot. Cast does the rest.

### Step 2 (Region only): Drag a box

The screen dims. Press and hold the mouse button, drag over the area you want, then let go.

<img src="docs/images/screenshot-region.png" alt="Selecting a region: a yellow box with its size shown, and a magnifier near the pointer" width="900">

- The small label shows the size of your box.
- The magnifier next to the pointer helps you line up the edge exactly.
- Press **Esc** to cancel. Click **Whole screen** to capture everything instead.

### Need a few seconds first? Use the timer

Pick **3s**, **5s** or **10s** before you click Region, Full screen or Window. A large countdown appears in the middle of the screen. Use the time to open the menu or page you want to show. The countdown itself never appears in your screenshot.

<img src="docs/images/countdown-window.png" alt="Countdown circle showing 4, with a Cancel button" width="200">

Click **Cancel** (or press **Esc**) to stop.

### Step 3: Draw on your screenshot

The screenshot opens in the editor. The tools are on the left. Pick a tool, then click or drag on the picture.

<img src="docs/images/annotate.png" alt="The screenshot editor with a red box, numbered steps 1 to 3, an arrow, a text note and a blurred name" width="900">

| Tool | Key | Use it to… |
|---|---|---|
| ↖ Select / move | V | Click something you drew to move it, resize it or delete it. |
| ↗ Arrow | A | Point at a button or menu. |
| ▢ Rectangle | R | Draw a box around something. |
| ◯ Ellipse | E | Circle something. |
| ✎ Pen | P | Draw freely. |
| 🖍 Highlighter | H | Mark text like a highlighter pen. |
| T Text callout | T | Write a note. Click, type, then press **Esc** when done. |
| # Step number | N | Add 1, 2, 3… in order. Ideal for "do this, then this". |
| ▦ Pixelate | X | Hide private details, such as names, emails or numbers. |
| 💧 Blur | B | Hide private details with a soft blur. |
| ☀ Spotlight | S | Darken everything except the area you drag. |

**Handy tips:**

- **Colours:** click a colour on the right (or press 1–8). The **Stroke** slider changes line thickness.
- **Made a mistake?** Press **Ctrl + Z** to undo. **Ctrl + Shift + Z** redoes.
- **Delete one drawing:** click it with Select, then press **Delete**.
- **Hiding private details is permanent** in the saved file. Nobody can "un-blur" it.

### Step 4: Share or save it

Use the buttons at the top right:

- **Copy** (Ctrl + C): copies the picture. Paste it straight into an email, chat or document with **Ctrl + V**.
- **PNG** (Ctrl + S) or **JPG**: saves a file. Cast suggests your **Documents\Cast** folder.
- **Pin:** keeps the picture floating on top of your other windows, which is handy as a reference while you work.

Here is the finished screenshot from this example:

<img src="docs/images/sample-annotated.png" alt="Finished screenshot with numbered steps, an arrow, a note and the name blurred" width="700">

---

## 4. Record your screen

<img src="docs/images/howto-record.gif" alt="Animation: set up a recording, record, edit and export a GIF" width="900">

### Step 1: Set up

Click **Record** at the top (or the yellow **New recording** button).

<img src="docs/images/record-setup.png" alt="The Record page: source, resolution, frame rate, audio, webcam and the Start recording button" width="900">

Work down the page:

1. **Source:** what to record.
   - **Entire screen:** everything on your screen.
   - **Application window:** one app only, even if other windows cover it.
   - **Custom region:** you drag a box, and only that part is recorded.
2. **Resolution:** leave it on **Native** unless you need a fixed size. **1920×1080** is standard "full HD".
3. **Frame rate:** **30 fps** is fine for most things. Choose **60 fps** for fast movement.
4. **Audio:**
   - **Microphone:** records your voice. Pick your microphone from the list. The dots move when it hears you.
   - **System audio:** records sounds from your computer, such as a video playing. Windows only.
5. **Webcam:** turn on **Picture-in-picture webcam** to include your face. Choose **Circle**, **Squircle** or **Rounded**. You can change this later.
6. **3-second countdown:** leave it ticked to get "3, 2, 1" before recording starts.
7. Click the red **Start recording** button at the top right.

### Step 2: While you record

Cast steps out of the way. You see two small things on your screen:

<img src="docs/images/while-recording.png" alt="While recording: a small control bar at the top of the screen and a round webcam bubble in the corner" width="900">

- **The control bar** at the top of the screen:
  - 🔍 marks a moment to zoom into later.
  - ⏸ pauses and resumes.
  - 🗑 throws the recording away (click twice to confirm).
  - **Stop** finishes.
- **Your webcam bubble** in the corner, so you can see yourself. Drag it anywhere.

Neither of them appears in your video. Your webcam is recorded separately and added neatly in the next step.

Now do what you want to show: click through your app, talk through the steps. Cast notes every click so it can zoom in on it later.

> 💡 You can also start and stop with **Alt + Shift + R** from any app, and pause with **Alt + Shift + P**.

### Step 3: Stop

Click **Stop**. Cast opens your recording in the editor.

---

## 5. Polish your video

Cast has already done most of the work: it added a zoom at every click, a background and your webcam bubble. Press **Play** (or the **Space** bar) to watch.

<img src="docs/images/editor.png" alt="The video editor: preview with zoom and webcam bubble, timeline at the bottom, settings on the right" width="900">

**The timeline** (bottom):

- The **yellow handles** at each end trim the start and end. Drag them inward to cut dead time.
- **Yellow dots** are your clicks. **Yellow bars** are zooms.
- Click anywhere on the timeline to jump there. The **←** and **→** keys step through the video.

**The panel on the right** has these sections, from top to bottom:

| Section | What you can do |
|---|---|
| **Auto-zoom** | Turn zooms on or off. Change how far Cast zooms (**Zoom scale**) and how gently (**Smoothness**). The list shows every zoom; click one to change or remove it. |
| | **From clicks** rebuilds zooms from your clicks. **Smart detect** finds moments where something changed on screen (handy when no clicks were recorded). The ↺ **Reset** button next to it removes only the zooms Smart detect added. |
| | **+ Zoom point** (above the timeline) adds your own zoom where the playhead is. |
| **Background** | **Styled canvas** puts your recording on a coloured background with rounded corners and a shadow. Pick a colour, a gradient or your own image. **Full frame** has no background: the recording fills the whole video. |
| **Frame** | The video shape: **16:9** for presentations and video sites, **9:16** for phones, **1:1** square for social posts, **4:3**, or **Auto**. |
| **Cursor** | Show a smooth, enlarged mouse pointer and click ripples. |
| **Webcam** | Show or hide your bubble, change its shape, size and ring colour. **Presenter background** can **blur** or **replace** what's behind you, all done on your computer. |
| **Keystrokes** | Show the keyboard shortcuts you pressed as on-screen badges. |

### Remove several zooms at once

Hold **Shift** and click zooms in the list (or on the timeline) to select several. Then press **Delete**, or use the buttons that appear: **Delete**, **Turn off** or **Turn on**. Press **Esc** to clear the selection.

<img src="docs/images/editor-select-zooms.png" alt="Two zooms selected, with Delete, Turn off and Turn on buttons" width="420">

---

## 6. Save it as a video or a GIF

Click the yellow **Export** button at the top right.

<img src="docs/images/export-video-options.png" alt="The Export window with MP4 selected: resolution and frame rate options" width="900">

**For a video (MP4):** best for longer recordings with sound.

1. Keep **MP4** selected.
2. Pick a **Resolution**: **1080p** suits most uses, **720p** makes a smaller file, **4K** gives the sharpest result.
3. Click **Export MP4** and wait a moment.

**For an animated GIF:** a short, silent, looping clip that plays anywhere, even inside an email or a chat message.

1. Click **Animated GIF**.
2. Pick a **Width**: **640px** suits most uses. Smaller means a lighter file.
3. Click **Export GIF**.

<img src="docs/images/export-gif-done.png" alt="Export finished: a preview, the file name and size, and Copy and Save buttons" width="900">

When it's ready:

- **Copy:** copies the actual file. Paste it into an email, a chat or a folder with **Ctrl + V**.
- **Save:** saves the file. Cast suggests **Documents\Cast**, in a sub-folder with the same name as your library folder.
- **Drag the file name** (the row with ⠿) straight into another app.

> 💡 Keep GIFs short (under 15 seconds) so the file stays small. Use MP4 for anything with sound.

---

## 7. Your library and folders

Everything you capture is kept on the **Home** page. New items go into the **Recent** folder.

<img src="docs/images/library-move.png" alt="Library with three items ticked, and the Move to menu open showing Recent and Onboarding folders" width="900">

**Open an item:** click its card. Screenshots open in the drawing editor; recordings open in the video editor.

**Find things:**

- **Filter:** **All**, **Recordings** or **Screenshots** (top right).
- **Sort:** **Newest first**, **Oldest first**, **Name A–Z**, **Name Z–A**, **Largest** or **Smallest**.
- **Pages:** when you have many items, use the page numbers at the bottom. Choose **Per page** to show 12, 24, 48 or 96 at a time.

**Organise with folders:**

- **New folder:** click the folder icon with **+** next to **FOLDERS**.
- **Move one item:** drag its card onto a folder, or click its **Move** icon.
- **Default folder:** point at a folder and click its ☆ star ("Save new captures here"). A gold ⭐ marks the folder new captures go to.

**Work with several items at once:**

1. Tick the box in the corner of a card. Cast shows a bar saying how many are selected.
2. Tick more, or hold **Shift** and tick another card to select everything in between. **Select all** takes the whole folder.
3. Click **Move to…** and pick a folder, or click **Delete**.
4. Press **Esc** (or the **✕**) to clear the selection.

---

## 8. Settings

Click the ⚙️ **gear** at the top right.

<img src="docs/images/settings.png" alt="Settings: global hotkeys, what happens after a screenshot, the Cast folder, and app options" width="900">

- **Global hotkeys:** shortcuts that work from any app. Click one and press the keys you'd like instead.
- **After a screenshot:** choose whether Cast copies it, opens the editor, and/or saves a PNG automatically.
- **Cast folder on disk:** where your saved files go. Click **Change** to pick another folder.
- **Keep running in the tray when closed:** closing the window keeps Cast ready near the clock, so your shortcuts keep working. Cast turns your camera off while it waits there.
- **Start Cast on system startup:** Cast starts quietly near the clock when your computer starts.

---

## 9. Keyboard shortcuts

**These work from any app** (you can change them in Settings):

| Do this | Press |
|---|---|
| Region screenshot | **Alt + Shift + S** |
| Full-screen screenshot | **Alt + Shift + F** |
| Window screenshot | **Alt + Shift + W** |
| Start / stop recording | **Alt + Shift + R** |
| Pause / resume recording | **Alt + Shift + P** |
| Mark a zoom point while recording | **Alt + Shift + Z** |

**Inside Cast:**

| Where | Key | Does |
|---|---|---|
| Anywhere | **Esc** | Closes a window or cancels |
| Screenshot editor | **Ctrl + Z** / **Ctrl + Shift + Z** | Undo / redo |
| Screenshot editor | **Ctrl + C** / **Ctrl + S** | Copy / save PNG |
| Screenshot editor | **1–8** | Pick a colour |
| Video editor | **Space** | Play / pause |
| Video editor | **← →** | Step through the video (hold **Shift** for 1 second) |
| Video editor | **Delete** | Remove the selected zoom(s) |
| Library | **Delete** | Delete the ticked items |

---

## 10. Questions and problems

**Windows says "Windows protected your PC".**
That's normal for a new app. Click **More info**, then **Run anyway**.

**Where is Cast after I close it?**
It's still running near the clock (bottom right, perhaps behind the **^** arrow). Click the Cast icon to open it. To close it completely, right-click the icon and choose **Quit Cast**.

**A shortcut doesn't work.**
Another app may already use it. Cast tells you and opens Settings, so you can choose different keys.

**My video has no computer sound.**
Turn on **System audio** on the Record page before you start. This works on Windows only.

**My webcam doesn't show.**
Close any other app that might be using the camera, such as a video call. On Windows, also check **Settings → Privacy & security → Camera** and allow desktop apps to use it.

**Where are my files?**
Your library lives inside Cast. Files you **Save** go to **Documents\Cast** unless you changed the folder in Settings.

**Does Cast upload anything?**
No. Your screenshots and recordings stay on your computer.

**How do I update Cast?**
Download the newest installer from this page and run it. Your library and settings are kept.

**How do I uninstall Cast?**
On Windows, open **Settings → Apps → Installed apps**, find **Cast**, click **⋯** and choose **Uninstall**.

---

<sub>Cast by ACEEN · version 1.1.2 · Free and open source under the [MIT licence](LICENSE) · For building Cast from source, see the [developer notes](docs/DEVELOPERS.md).</sub>
