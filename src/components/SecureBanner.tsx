import { ShieldAlert } from 'lucide-react';

/** Screen capture only works in a secure context; explain how to get one. */
export function SecureBanner() {
  if (window.isSecureContext) return null;
  const https = `https://${location.host}${location.pathname}`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gold/40 bg-gold-100 px-4 py-2 text-sm text-teal-900">
      <ShieldAlert size={18} className="shrink-0 text-gold-600" />
      <span className="font-semibold">Capture is blocked on plain HTTP from another machine.</span>
      <span>
        Open <a className="font-semibold text-brand underline" href={https}>{https}</a> (accept the local certificate once), or use{' '}
        <code className="rounded bg-white/70 px-1">http://localhost:{location.port || 80}</code> through an SSH tunnel.
      </span>
    </div>
  );
}
