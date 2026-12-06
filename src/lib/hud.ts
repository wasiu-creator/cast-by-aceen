// Messages between the recorder (main window) and the desktop's floating HUD window.
export type HudCommand = 'stop' | 'pause' | 'mark' | 'cancel' | 'toggle';
export interface HudState { phase: 'countdown' | 'recording' | 'paused'; elapsed: number; count: number; clicks: number; mic: number }
export const hudChannel = () => new BroadcastChannel('cast-hud');
