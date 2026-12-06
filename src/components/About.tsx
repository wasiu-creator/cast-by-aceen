import { useEffect, useState } from 'react';
import { Modal, Kbd, Button } from './ui';
import { captureSupport } from '../lib/capture';
import { APP_VERSION, desktop, linkEnabled } from '../lib/desktop';

export function Splash() {
  return (
    <div className="pointer-events-none fixed inset-0 z-[200] flex items-center justify-center bg-brand" style={{ animation: 'splash-in .3s reverse both 1.2s' }}>
      <div className="splash-in flex flex-col items-center gap-5">
        <img src="/icon-512x512.png" alt="" className="h-36 w-36 rounded-[2rem] shadow-2xl ring-1 ring-white/10" />
        <div className="flex items-center gap-2 text-sm font-semibold tracking-[0.3em] text-teal-100">
          <span className="rec-dot h-2 w-2 rounded-full bg-rec" /> CAST BY ACEEN
        </div>
      </div>
    </div>
  );
}

export function About({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = captureSupport();
  const [hot, setHot] = useState<Record<string, string> | null>(null);
  useEffect(() => { if (open) desktop?.getSettings().then((x) => setHot(x.hotkeys)); }, [open]);
  const row = (label: string, ok: boolean) => (
    <li className="flex items-center justify-between py-1 text-sm">
      <span className="text-teal-800">{label}</span>
      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ok ? 'bg-teal-100 text-brand' : 'bg-red-50 text-rec'}`}>{ok ? 'Available' : 'Missing'}</span>
    </li>
  );
  return (
    <Modal open={open} onClose={onClose} wide>
      <div className="grid md:grid-cols-[260px_1fr]">
        <div className="flex flex-col items-center justify-center gap-4 rounded-l-2xl bg-paper p-8">
          <img src="/cast-camera-transparent.png" alt="Cast camera mark" className="w-40" />
          <img src="/cast-by-aceen-logo-transparent.png" alt="Cast by ACEEN" className="w-48" />
          <span className="text-xs font-semibold text-teal-600">Version {APP_VERSION}</span>
        </div>
        <div className="p-6">
          <h2 className="text-xl font-bold text-teal-900">Capture, polish, share.</h2>
          <p className="mt-1 text-sm text-teal-700">
            Cast records walkthroughs and grabs annotated screenshots for training and onboarding — auto-zoom on clicks, branded framing and fast export, with no timeline to fight.
          </p>
          <h3 className="mt-5 text-xs font-bold uppercase tracking-wider text-teal-600">{desktop ? 'This device' : 'This browser'}</h3>
          <ul className="mt-1 divide-y divide-teal-50">
            {row('Secure context (needed for capture)', s.secure)}
            {row('Screen capture', s.display)}
            {row('Recording (MediaRecorder)', s.recorder)}
            {row('WebCodecs export', s.webcodecs)}
            {row('Copy images to clipboard', s.clipboardImage)}
            {row('Always-on-top pins & controls', s.docPip || !!desktop)}
          </ul>
          <h3 className="mt-5 text-xs font-bold uppercase tracking-wider text-teal-600">Shortcuts</h3>
          <div className="mt-2 grid grid-cols-2 gap-y-1.5 text-sm text-teal-800">
            {([['region', 'Region shot', 'Alt+S'], ['fullscreen', 'Full screen shot', 'Alt+F'], ['window', 'Window shot', 'Alt+W'], ['record', desktop ? 'Start / stop recording' : 'Recorder', 'Alt+R']] as const).map(([k, label, web]) => (
              <span key={k}>{(hot ? hot[k] || '—' : web).split('+').map((x) => <Kbd key={x}>{x}</Kbd>)} {label}</span>
            ))}
          </div>
          <h3 className="mt-5 text-xs font-bold uppercase tracking-wider text-teal-600">Privacy</h3>
          <div className="mt-2 space-y-2 text-xs leading-relaxed text-teal-700">
            <p>
              <strong className="text-teal-900">Cast keeps your media on this device.</strong> Recordings and screenshots stay in Cast’s local library until you
              save, export or share them. {linkEnabled ? <>Nothing is uploaded unless you click <em>Link</em>, and then only to the share destination set in Settings.</> : 'Cast never uploads anything.'}
            </p>
            <p>
              From the ACEEN Privacy Policy: <q className="italic">We do not sell or rent personal information.</q> You may ask to access, correct or delete
              information ACEEN holds about you, using the contact details below.
            </p>
            <p className="flex flex-wrap gap-x-3 font-semibold">
              <a className="text-brand underline" href="https://aceen.com/privacy-policy/" target="_blank" rel="noreferrer">Privacy Policy</a>
              <a className="text-brand underline" href="https://aceen.com/terms-and-conditions/" target="_blank" rel="noreferrer">Terms &amp; Conditions</a>
            </p>
          </div>
          <h3 className="mt-5 text-xs font-bold uppercase tracking-wider text-teal-600">Contact ACEEN</h3>
          <address className="mt-2 grid gap-1 text-xs not-italic text-teal-800">
            <a className="text-brand underline" href="mailto:support@aceen.com">support@aceen.com</a>
            <a className="text-brand underline" href="tel:+14436789781">+1 (443) 678-9781</a>
            <span>1817 Whitehead Rd, Unit A, Woodlawn, MD 21207, United States</span>
            <a className="text-brand underline" href="https://aceen.com/contact/" target="_blank" rel="noreferrer">aceen.com/contact</a>
          </address>
          <p className="mt-4 text-[11px] text-teal-500">Copyright © {new Date().getFullYear()} ACEEN. All rights reserved.</p>
          <div className="mt-5 flex justify-end"><Button onClick={onClose}>Close</Button></div>
        </div>
      </div>
    </Modal>
  );
}
