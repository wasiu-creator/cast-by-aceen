// Bridge to the Cast desktop app (Electron preload). `desktop` is null in a plain browser.
export interface DesktopSource { id: string; name: string; kind: 'screen' | 'window'; thumbnail: string; displayId?: string; appIcon?: string | null }
export interface DesktopSettings {
  hotkeys: Record<'region' | 'fullscreen' | 'window' | 'record' | 'pause' | 'mark', string>;
  afterCapture: { copy: boolean; openEditor: boolean; save: boolean };
  saveFolder: string;
  share?: ShareSettings;
  closeToTray: boolean;
  launchAtLogin: boolean;
}
export type ShareMode = 'off' | 'server' | 'folder' | 'sftp';
export interface ShareSettings {
  mode: ShareMode;
  /** Cast server address (mode "server") */
  server: string;
  /** Any folder — typically one synced by OneDrive, Google Drive, Dropbox or Box (mode "folder") */
  folder: string;
  /** Optional public address of that folder; the file name is appended to make a link */
  folderLinkBase: string;
  sftp: { host: string; port: number; username: string; privateKeyPath: string; dir: string; linkBase: string; hasPassword?: boolean; password?: string | null };
}
/** `url` is null when the destination has no public link prefix; `where` says where the file went. */
export interface ShareResult { url: string | null; expiresAt?: string; where?: string; path?: string; remote?: string }
export type DesktopCommand =
  | { type: 'navigate'; route: string }
  | { type: 'shot'; mode: 'region' | 'monitor' | 'window' }
  | { type: 'record'; action: 'toggle' | 'pause' | 'mark' | 'stop' }
  | { type: 'settings' }
  | { type: 'image'; png: ArrayBuffer; w: number; h: number };
export interface DesktopTelemetry { type: 'move' | 'down' | 'up' | 'key'; x?: number; y?: number; button?: number; key?: string; mods?: string[] }

export interface CastDesktop {
  platform: 'win32' | 'darwin' | 'linux';
  version: string;
  /** false in builds made without the Link feature (CAST_LINK=0) */
  link?: boolean;
  getSources(kinds: ('screen' | 'window')[]): Promise<DesktopSource[]>;
  /** Choose what the next getDisplayMedia() call captures; `audio` asks for system loopback audio. */
  selectSource(id: string, audio: boolean): Promise<void>;
  cursorDisplayId(): Promise<string>;
  /** Native region picker over the live desktop; resolves to a rect normalized to that display, or null. */
  pickRegion(displayId: string, aspect: number | null): Promise<{ x: number; y: number; w: number; h: number } | null>;
  telemetryStart(displayId: string | null): Promise<boolean>;
  telemetryStop(): Promise<void>;
  onTelemetry(cb: (e: DesktopTelemetry) => void): () => void;
  onCommand(cb: (c: DesktopCommand) => void): () => void;
  recordingState(state: { phase: 'idle' | 'countdown' | 'recording' | 'paused'; region?: { displayId: string; x: number; y: number; w: number; h: number } | null; cam?: { id: string; shape: string } | null }): void;
  copyImage(png: ArrayBuffer): Promise<void>;
  copyFile(data: ArrayBuffer, name: string): Promise<boolean>;
  saveFile(data: ArrayBuffer, name: string, folder?: string, ask?: boolean): Promise<string | null>;
  share(data: ArrayBuffer, type: string, name?: string): Promise<ShareResult>;
  /** Checks a destination (the current one, with `patch` applied) without saving it. */
  testShare(patch: Partial<ShareSettings>): Promise<string>;
  cloudFolders(): Promise<{ name: string; path: string }[]>;
  chooseFile(current?: string): Promise<string | null>;
  onShareProgress(cb: (p: number) => void): () => void;
  pin(png: ArrayBuffer, w: number, h: number, name: string): Promise<void>;
  getSettings(): Promise<DesktopSettings>;
  setSettings(s: Omit<Partial<DesktopSettings>, 'share'> & { share?: Partial<ShareSettings> }): Promise<DesktopSettings>;
  showItemInFolder(path: string): void;
  chooseFolder(current: string): Promise<string | null>;
  /** Native region / full-screen capture of the desktop; the result arrives as an 'image' command. */
  capture(mode: 'region' | 'monitor', delay?: number): Promise<void>;
  /** Big on-screen countdown (hidden from captures); false if cancelled. */
  countdown(seconds: number): Promise<boolean>;
  cancelCountdown(): void;
  overlayInit(): Promise<{ image: string; w: number; h: number; mode: 'shot' | 'record'; aspect: number | null }>;
  overlayDone(rect: { x: number; y: number; w: number; h: number } | null): void;
  pinInit(): Promise<{ url: string; name: string; w: number; h: number }>;
  window(action: 'show' | 'hide' | 'minimize' | 'close'): void;
}

export const desktop: CastDesktop | null = (window as unknown as { castDesktop?: CastDesktop }).castDesktop ?? null;

/** Whether this build offers Link (always in the browser; desktop builds can leave it out). */
export const linkEnabled = !desktop || desktop.link !== false;

/** The running version: the desktop app's own (builds can be stamped differently from package.json). */
export const APP_VERSION = desktop?.version ?? __APP_VERSION__;
