import { useEffect, useState } from 'react';
import { Cloud, FolderOpen, KeyRound, Keyboard, Loader2, PlugZap, Settings as Cog, Share2, X } from 'lucide-react';
import { desktop, linkEnabled, type DesktopSettings, type ShareMode, type ShareSettings } from '../lib/desktop';
import { Button, Modal, Toggle, useToast } from './ui';

const HOTKEY_LABELS: Record<keyof DesktopSettings['hotkeys'], string> = {
  region: 'Region screenshot', fullscreen: 'Full-screen screenshot', window: 'Window screenshot',
  record: 'Start / stop recording', pause: 'Pause / resume recording', mark: 'Mark a zoom point',
};

function accelFrom(e: React.KeyboardEvent): string | null {
  const k = e.key;
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null;
  const mods = [e.ctrlKey && 'Ctrl', e.metaKey && 'Super', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean) as string[];
  const named: Record<string, string> = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc' };
  const key = named[k] ?? (k === 'PrintScreen' ? 'PrintScreen' : k.length === 1 ? k.toUpperCase() : k);
  return [...mods, key].join('+');
}

/** Desktop app preferences. */
export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [s, setS] = useState<DesktopSettings | null>(null);
  const [recording, setRecording] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => { if (open) desktop?.getSettings().then(setS); }, [open]);
  if (!desktop || !s) return null;
  const update = async (patch: Parameters<NonNullable<typeof desktop>['setSettings']>[0]) => {
    try { setS(await desktop!.setSettings(patch)); } catch (e) { toast('error', (e as Error).message); }
  };
  return (
    <Modal open={open} onClose={onClose} wide>
      <div className="flex items-center justify-between border-b border-teal-100 px-6 py-4">
        <h2 className="flex items-center gap-2 text-lg font-bold text-teal-900"><Cog size={20} className="text-brand" />Settings</h2>
        <button onClick={onClose} className="rounded-lg p-1.5 text-teal-600 hover:bg-teal-50" aria-label="Close"><X size={18} /></button>
      </div>
      <div className="grid gap-8 p-6 md:grid-cols-2">
        <div>
          <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-teal-700"><Keyboard size={14} />Global hotkeys</h3>
          <p className="mt-1 text-xs text-teal-600">They work from any app. Click a shortcut, then press the new keys.</p>
          <div className="mt-3 space-y-1.5">
            {(Object.keys(HOTKEY_LABELS) as (keyof DesktopSettings['hotkeys'])[]).map((k) => (
              <div key={k} className="flex items-center justify-between gap-3">
                <span className="text-sm text-teal-800">{HOTKEY_LABELS[k]}</span>
                <button
                  onClick={() => setRecording(k)}
                  onKeyDown={(e) => {
                    if (recording !== k) return;
                    e.preventDefault();
                    if (e.key === 'Escape') { setRecording(null); return; }
                    if (e.key === 'Backspace' || e.key === 'Delete') { update({ hotkeys: { ...s.hotkeys, [k]: '' } }); setRecording(null); return; }
                    const a = accelFrom(e);
                    if (a) { update({ hotkeys: { ...s.hotkeys, [k]: a } }); setRecording(null); }
                  }}
                  onBlur={() => setRecording(null)}
                  className={`min-w-36 rounded-lg border px-2 py-1 text-right font-mono text-xs ${recording === k ? 'border-gold bg-gold-100 text-teal-900' : 'border-teal-100 bg-white text-teal-800 hover:border-brand'}`}
                >{recording === k ? 'Press keys…' : s.hotkeys[k] || 'None'}</button>
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-5">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">After a screenshot</h3>
            <Toggle checked={s.afterCapture.copy} onChange={(v) => update({ afterCapture: { ...s.afterCapture, copy: v } })} label="Copy image to clipboard" />
            <Toggle checked={s.afterCapture.openEditor} onChange={(v) => update({ afterCapture: { ...s.afterCapture, openEditor: v } })} label="Open in the editor" />
            <Toggle checked={s.afterCapture.save} onChange={(v) => update({ afterCapture: { ...s.afterCapture, save: v } })} label="Save a PNG to the Cast folder" />
          </div>
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">Cast folder on disk</h3>
            <div className="mt-2 flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate rounded-lg bg-teal-50 px-2 py-1.5 font-mono text-xs text-teal-800" title={s.saveFolder}>{s.saveFolder}</span>
              <Button size="sm" variant="outline" onClick={async () => { const f = await desktop!.chooseFolder(s.saveFolder); if (f) update({ saveFolder: f }); }}><FolderOpen size={13} />Change</Button>
            </div>
            <p className="mt-1 text-xs text-teal-600">Exports are saved in sub-folders that match your Home folders (for example Recent).</p>
          </div>
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700">App</h3>
            <Toggle checked={s.closeToTray} onChange={(v) => update({ closeToTray: v })} label="Keep running in the tray when closed" />
            <Toggle checked={s.launchAtLogin} onChange={(v) => update({ launchAtLogin: v })} label="Start Cast on system startup" />
          </div>
        </div>
      </div>
      {linkEnabled && s.share && <ShareSection share={s.share} update={update} />}
    </Modal>
  );
}

const MODES: { id: ShareMode; label: string; hint: string }[] = [
  { id: 'off', label: 'Off', hint: 'Link is turned off. Nothing is uploaded anywhere.' },
  { id: 'folder', label: 'Folder / cloud drive', hint: 'Copies the file into a folder — pick one synced by OneDrive, Google Drive, Dropbox or Box and it uploads from there.' },
  { id: 'sftp', label: 'SFTP', hint: 'Uploads to your SFTP server — Files.com, your own host, or any provider that offers SFTP.' },
  { id: 'server', label: 'Cast server', hint: 'Uploads to a Cast server, which returns a link that expires after a few days.' },
];

const field = 'w-full rounded-lg border border-teal-100 px-2 py-1.5 font-mono text-sm outline-none focus:border-brand';

/** Where “Link” sends files. Each person sets their own; nothing here is shared with anyone. */
function ShareSection({ share, update }: { share: ShareSettings; update: (p: { share: Partial<ShareSettings> }) => Promise<void> }) {
  const toast = useToast();
  const [clouds, setClouds] = useState<{ name: string; path: string }[]>([]);
  const [pw, setPw] = useState('');
  const [testing, setTesting] = useState(false);
  useEffect(() => { desktop?.cloudFolders().then(setClouds).catch(() => {}); }, []);
  const set = (p: Partial<ShareSettings>) => update({ share: p });
  const setSftp = (p: Partial<ShareSettings['sftp']>) => update({ share: { sftp: { ...share.sftp, ...p } } });
  const test = async () => {
    setTesting(true);
    try { toast('success', await desktop!.testShare(pw ? { sftp: { ...share.sftp, password: pw } } : {})); }
    catch (e) { toast('error', (e as Error).message); }
    finally { setTesting(false); }
  };
  const mode = MODES.find((m) => m.id === share.mode) ?? MODES[0];
  return (
    <div className="border-t border-teal-100 px-6 py-5">
      <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-teal-700"><Share2 size={14} />Share links — where “Link” sends files</h3>
      <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Share destination">
        {MODES.map((m) => (
          <button key={m.id} role="radio" aria-checked={share.mode === m.id} onClick={() => set({ mode: m.id })}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${share.mode === m.id ? 'bg-brand text-white' : 'bg-teal-50 text-teal-800 hover:bg-teal-100'}`}>{m.label}</button>
        ))}
      </div>
      <p className="mt-2 text-xs text-teal-600">{mode.hint}</p>

      {share.mode === 'folder' && (
        <div className="mt-3 space-y-3">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate rounded-lg bg-teal-50 px-2 py-1.5 font-mono text-xs text-teal-800" title={share.folder}>{share.folder || 'No folder chosen'}</span>
            <Button size="sm" variant="outline" onClick={async () => { const f = await desktop!.chooseFolder(share.folder); if (f) set({ folder: f }); }}><FolderOpen size={13} />Choose…</Button>
          </div>
          {clouds.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-teal-600">Found on this computer:</span>
              {clouds.map((c) => (
                <button key={c.path} onClick={() => set({ folder: `${c.path}${c.path.includes('\\') ? '\\' : '/'}Cast` })} title={c.path}
                  className="rounded-full bg-teal-50 px-2.5 py-1 font-semibold text-teal-800 hover:bg-teal-100"><Cloud size={11} className="mr-1 inline" />{c.name}</button>
              ))}
            </div>
          )}
          <label className="block">
            <span className="text-xs font-semibold text-teal-700">Public link prefix (optional)</span>
            <input key={share.folderLinkBase} defaultValue={share.folderLinkBase} onBlur={(e) => set({ folderLinkBase: e.target.value.trim() })} placeholder="https://files.example.com/cast/" className={`mt-1 ${field}`} />
            <span className="mt-1 block text-[11px] text-teal-600">If this folder is published on the web, Cast adds the file name to this address and copies the link. Leave it empty and Cast copies the file’s location; share it from your cloud drive.</span>
          </label>
        </div>
      )}

      {share.mode === 'sftp' && (
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_90px]">
          <label className="block"><span className="text-xs font-semibold text-teal-700">Host</span>
            <input key={`h${share.sftp.host}`} defaultValue={share.sftp.host} onBlur={(e) => setSftp({ host: e.target.value.trim() })} placeholder="yourcompany.files.com" className={`mt-1 ${field}`} /></label>
          <label className="block"><span className="text-xs font-semibold text-teal-700">Port</span>
            <input key={`p${share.sftp.port}`} defaultValue={share.sftp.port} inputMode="numeric" onBlur={(e) => setSftp({ port: Number(e.target.value) || 22 })} className={`mt-1 ${field}`} /></label>
          <label className="block"><span className="text-xs font-semibold text-teal-700">User name</span>
            <input key={`u${share.sftp.username}`} defaultValue={share.sftp.username} onBlur={(e) => setSftp({ username: e.target.value.trim() })} autoComplete="off" className={`mt-1 ${field}`} /></label>
          <div />
          <label className="block"><span className="text-xs font-semibold text-teal-700">{share.sftp.privateKeyPath ? 'Key passphrase' : 'Password'}</span>
            <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password"
              onBlur={() => { if (pw) { setSftp({ password: pw }); setPw(''); } }}
              placeholder={share.sftp.hasPassword ? 'Saved — type to replace' : ''} className={`mt-1 ${field}`} />
            <span className="mt-1 flex items-center gap-2 text-[11px] text-teal-600">
              Stored encrypted by your operating system.
              {share.sftp.hasPassword && <button className="font-semibold text-rec underline" onClick={() => setSftp({ password: null })}>Forget</button>}
            </span>
          </label>
          <div />
          <div className="block sm:col-span-2"><span className="text-xs font-semibold text-teal-700">Private key (optional)</span>
            <div className="mt-1 flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate rounded-lg bg-teal-50 px-2 py-1.5 font-mono text-xs text-teal-800">{share.sftp.privateKeyPath || 'None — use the password'}</span>
              <Button size="sm" variant="outline" onClick={async () => { const f = await desktop!.chooseFile(share.sftp.privateKeyPath); if (f) setSftp({ privateKeyPath: f }); }}><KeyRound size={13} />Choose…</Button>
              {share.sftp.privateKeyPath && <Button size="sm" variant="ghost" onClick={() => setSftp({ privateKeyPath: '' })}>Clear</Button>}
            </div>
          </div>
          <label className="block sm:col-span-2"><span className="text-xs font-semibold text-teal-700">Remote folder</span>
            <input key={`d${share.sftp.dir}`} defaultValue={share.sftp.dir} onBlur={(e) => setSftp({ dir: e.target.value.trim() || '/' })} placeholder="/cast" className={`mt-1 ${field}`} /></label>
          <label className="block sm:col-span-2"><span className="text-xs font-semibold text-teal-700">Public link prefix (optional)</span>
            <input key={`l${share.sftp.linkBase}`} defaultValue={share.sftp.linkBase} onBlur={(e) => setSftp({ linkBase: e.target.value.trim() })} placeholder="https://files.example.com/cast/" className={`mt-1 ${field}`} />
            <span className="mt-1 block text-[11px] text-teal-600">The web address of the remote folder, if it has one. Cast adds the file name and copies the link.</span></label>
        </div>
      )}

      {share.mode === 'server' && (
        <label className="mt-3 block">
          <span className="text-xs font-semibold text-teal-700">Cast server address</span>
          <input key={share.server} defaultValue={share.server} onBlur={(e) => set({ server: e.target.value.trim() })} placeholder="https://cast.your-company.example" className={`mt-1 ${field}`} />
          <span className="mt-1 block text-[11px] text-teal-600">Use an address the people you share with can open. Self-signed certificates are accepted only on a private network.</span>
        </label>
      )}

      {share.mode !== 'off' && (
        <div className="mt-3 flex justify-end">
          <Button size="sm" variant="outline" onClick={test} disabled={testing}>{testing ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />}Test</Button>
        </div>
      )}
    </div>
  );
}
