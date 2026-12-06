import { Camera, Home as HomeIcon, Info, Settings, Video } from 'lucide-react';
import { APP_VERSION, desktop } from '../lib/desktop';
import { go, type Route } from '../App';
import { GetDesktopApp } from './GetDesktopApp';

export function Header({ route, onAbout, onSettings }: { route: Route; onAbout: () => void; onSettings?: () => void }) {
  const tab = (active: boolean) =>
    `inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors ${active ? 'bg-brand text-white' : 'text-teal-800 hover:bg-teal-100'}`;
  return (
    <header className="app-drag z-20 flex h-14 shrink-0 items-center gap-4 border-b border-teal-100 bg-white px-4">
      <button onClick={() => go({ name: 'home' })} className="flex items-center" aria-label="Cast home">
        <img src="/cast-by-aceen-logo-transparent.png" alt="Cast by ACEEN" className="h-10 w-auto" />
      </button>
      <nav className="ml-2 flex items-center gap-1">
        <button className={tab(route.name === 'home')} onClick={() => go({ name: 'home' })}><HomeIcon size={16} />Home</button>
        <button className={tab(route.name === 'annotate')} onClick={() => go({ name: 'home' })} title="Take a screenshot from Home"><Camera size={16} />Capture</button>
        <button className={tab(route.name === 'record' || route.name === 'polish')} onClick={() => go({ name: 'record' })}><Video size={16} />Record</button>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <GetDesktopApp variant="header" />
        <span className="hidden items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-700 md:inline-flex">
          <span className="h-1.5 w-1.5 rounded-full bg-rec" /> v{APP_VERSION}
        </span>
        {desktop && onSettings && <button onClick={onSettings} className="no-drag inline-flex h-9 w-9 items-center justify-center rounded-lg text-teal-700 hover:bg-teal-100" aria-label="Settings"><Settings size={18} /></button>}
        <button onClick={onAbout} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-teal-700 hover:bg-teal-100" aria-label="About Cast"><Info size={18} /></button>
      </div>
    </header>
  );
}
