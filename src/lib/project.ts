import type { EditState, NRect, TelemetryEvent } from './types';
import { BG_PRESETS, BRAND } from './brand';
import { segmentsFromTelemetry } from './motion';

export function defaultEdits(opts: {
  duration: number; crop?: NRect; telemetry: TelemetryEvent[]; hasWebcam: boolean; cursorCaptured: boolean;
}): EditState {
  const smoothness = 0.5;
  const hasMoves = opts.telemetry.some((e) => e.type === 'move');
  return {
    trim: [0, opts.duration],
    crop: opts.crop ?? { x: 0, y: 0, w: 1, h: 1 },
    aspect: 'auto',
    background: structuredClone(BG_PRESETS[0].bg),
    frame: { padding: 0.06, radius: 18, shadow: 0.6, border: false },
    zoom: {
      auto: true,
      scale: 1.6,
      smoothness,
      followCursor: hasMoves,
      segments: segmentsFromTelemetry(opts.telemetry, smoothness, opts.duration),
    },
    cursor: {
      show: hasMoves,
      smoothing: 0.5,
      scale: 1.2,
      halo: false,
      ripple: true,
      color: BRAND.gold,
      customPointer: hasMoves && !opts.cursorCaptured,
    },
    webcam: { show: opts.hasWebcam, shape: 'circle', size: 0.24, x: 0.86, y: 0.8, mirror: true, border: true },
    keys: { show: opts.telemetry.some((e) => e.type === 'key'), mode: 'shortcuts', position: 'bottom' },
  };
}
