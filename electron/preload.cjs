// Exposes a narrow, typed bridge (window.castDesktop) to the Cast UI. See src/lib/desktop.ts.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Rethrow main-process errors with just their message (Electron prefixes "Error invoking remote method…").
const invoke = (ch, ...args) => ipcRenderer.invoke(ch, ...args).catch((e) => {
  throw new Error(String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''));
});
const subscribe = (ch) => (cb) => {
  const h = (_e, v) => cb(v);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};
const info = ipcRenderer.sendSync('app:info');

contextBridge.exposeInMainWorld('castDesktop', {
  platform: info.platform,
  version: info.version,
  link: info.link !== false,
  getSources: (kinds) => invoke('sources:list', kinds),
  selectSource: (id, audio) => invoke('sources:select', id, audio),
  cursorDisplayId: () => invoke('screen:cursorDisplay'),
  pickRegion: (displayId, aspect) => invoke('region:pick', displayId, aspect),
  telemetryStart: (displayId) => invoke('tele:start', displayId),
  telemetryStop: () => invoke('tele:stop'),
  onTelemetry: subscribe('tele:event'),
  onCommand: subscribe('command'),
  recordingState: (state) => ipcRenderer.send('rec:state', state),
  copyImage: (png) => invoke('clip:image', png),
  copyFile: (data, name) => invoke('clip:file', data, name),
  saveFile: (data, name, folder, ask) => invoke('file:save', data, name, folder, ask),
  share: (data, type, name) => invoke('share', data, type, name),
  testShare: (patch) => invoke('share:test', patch),
  cloudFolders: () => invoke('share:cloudFolders'),
  chooseFile: (current) => invoke('dialog:file', current),
  onShareProgress: subscribe('share:progress'),
  pin: (png, w, h, name) => invoke('pin', png, w, h, name),
  getSettings: () => invoke('settings:get'),
  setSettings: (patch) => invoke('settings:set', patch),
  showItemInFolder: (p) => ipcRenderer.send('shell:show', p),
  chooseFolder: (current) => invoke('dialog:folder', current),
  capture: (mode, delay) => invoke('capture', mode, delay),
  countdown: (seconds) => invoke('countdown', seconds),
  cancelCountdown: () => ipcRenderer.send('countdown:cancel'),
  overlayInit: () => invoke('overlay:init'),
  overlayDone: (rect) => ipcRenderer.send('overlay:done', rect),
  pinInit: () => invoke('pin:init'),
  window: (action) => ipcRenderer.send('win', action),
});
