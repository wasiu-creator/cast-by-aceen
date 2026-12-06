/** Rectangle in normalized source coordinates (0..1). */
export interface NRect { x: number; y: number; w: number; h: number }

export type TelemetryEvent =
  | { t: number; type: 'move'; x: number; y: number }
  | { t: number; type: 'down' | 'up'; x: number; y: number; button: number }
  | { t: number; type: 'key'; key: string; mods: string[] }
  | { t: number; type: 'mark'; x: number; y: number };

export type Surface = 'monitor' | 'window' | 'browser' | 'region';

export interface ZoomSegment {
  id: string;
  start: number;          // seconds, source time
  end: number;
  x: number; y: number;   // focus, normalized source coords
  scale: number | null;   // null = use global scale
  enabled: boolean;
  source: 'click' | 'detected' | 'manual' | 'mark';
}

/** 'none' = no canvas: the recording fills the whole output frame. */
export type BgKind = 'gradient' | 'solid' | 'image' | 'none';
export interface Background {
  kind: BgKind;
  colors: string[];       // gradient stops or [solid]
  angle: number;          // degrees for gradients
  glow: boolean;          // soft brand light blobs
  image?: string;         // data URL
  blur?: number;
}

export type CamShape = 'circle' | 'squircle' | 'rounded';
export type Aspect = 'auto' | '16:9' | '9:16' | '1:1' | '4:3';

export interface EditState {
  trim: [number, number];
  crop: NRect;
  aspect: Aspect;
  background: Background;
  frame: { padding: number; radius: number; shadow: number; border: boolean };
  zoom: { auto: boolean; scale: number; smoothness: number; followCursor: boolean; segments: ZoomSegment[] };
  cursor: { show: boolean; smoothing: number; scale: number; halo: boolean; ripple: boolean; color: string; customPointer: boolean };
  webcam: {
    show: boolean; shape: CamShape; size: number; x: number; y: number; mirror: boolean; border: boolean;
    /** Presenter background: keep it, blur it, or replace it (on-device person segmentation). */
    bgMode?: 'original' | 'blur' | 'replace';
    bg?: Background;
    bgBlur?: number;
    ringColor?: string;
  };
  keys: { show: boolean; mode: 'shortcuts' | 'all'; position: 'bottom' | 'top' };
}

export interface RecordingProject {
  id: string;
  folder?: string;          // library folder path, e.g. 'Cast/Recent'
  kind: 'recording';
  name: string;
  createdAt: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  surface: Surface;
  preset: string;           // 'native' | '1920x1080' | '1280x720'
  hasAudio: boolean;
  hasWebcam: boolean;
  webcamOffset: number;     // seconds the webcam recording lags the screen
  telemetry: TelemetryEvent[];
  telemetrySource: 'helper' | 'none';
  cursorCaptured: boolean;  // whether the system cursor is baked into the video
  edits: EditState;
  thumb?: string;
}

export interface ScreenshotItem {
  id: string;
  folder?: string;
  kind: 'screenshot';
  name: string;
  createdAt: number;
  width: number;
  height: number;
  thumb?: string;
}

export type LibraryItem = RecordingProject | ScreenshotItem;
