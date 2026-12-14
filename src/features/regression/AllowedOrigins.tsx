import { Button } from '@bhramastra/ui';
import { ChevronDown, ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import { blockedOriginOf } from '../../regression/protocol';
import { useRegressionStore } from '../../store/useRegressionStore';


/**
 * Shown instead of the plain error when the companion refused a public address. Allowing it is a
 * deliberate, confirmed step: the companion will then drive a browser against that address.
 */
export function BlockedOriginNotice({ message }: { message: string }) {
  const origin = blockedOriginOf(message);
  const allowOrigin = useRegressionStore((s) => s.allowOrigin);
  const busy = useRegressionStore((s) => s.allowBusy);
  const failure = useRegressionStore((s) => s.allowError);
  const [confirming, setConfirming] = useState(false);
  if (!origin) return null;

  return (
    <div className="flex flex-col gap-2" data-testid="reg-blocked-origin">
      <p className="m-0">
        <strong>{origin}</strong> is not a local address, so the companion will not test it until you allow it.
      </p>
      {!confirming ? (
        <Button size="small" data-testid="reg-allow-origin" onClick={() => setConfirming(true)}>
          Allow {origin}…
        </Button>
      ) : (
        <div className="flex flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-bg/60 p-2.5 text-text" data-testid="reg-allow-confirm">
          <p className="m-0 text-[12.5px]">
            Let the companion run automated tests, including logins you type, against <strong>{origin}</strong>? Only allow sites you own or have permission to test.
          </p>
          <div className="flex gap-2">
            <Button
              size="small"
              data-testid="reg-allow-confirm-yes"
              disabled={busy}
              onClick={() => void allowOrigin(origin).then((ok) => { if (ok) setConfirming(false); })}
            >
              {busy ? 'Allowing…' : 'Allow'}
            </Button>
            <Button size="small" data-testid="reg-allow-confirm-no" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {failure && <span data-testid="reg-allow-error" className="text-[12px]">{failure}</span>}
    </div>
  );
}

/** The public addresses the companion may test, with Remove for the ones allowed here. */
export function AllowedOriginsList() {
  const allowed = useRegressionStore((s) => s.allowed);
  const busy = useRegressionStore((s) => s.allowBusy);
  const failure = useRegressionStore((s) => s.allowError);
  const removeAllowed = useRegressionStore((s) => s.removeAllowed);
  if (allowed.length === 0) return null;

  return (
    <details className="group px-3" data-testid="reg-allowed">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2.5 text-[12.5px] text-text">
        <ShieldAlert size={15} aria-hidden="true" className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1">Allowed public addresses ({allowed.length})</span>
        <ChevronDown size={15} aria-hidden="true" className="shrink-0 text-muted -rotate-90 group-open:rotate-0" />
      </summary>
      <ul className="m-0 flex list-none flex-col p-0 pb-2">
        {allowed.map((entry) => (
          <li key={entry.origin} className="flex min-h-[36px] items-center justify-between gap-2 text-[12px] text-text" data-testid={`reg-allowed-${entry.origin}`}>
            <span className="min-w-0 truncate" title={entry.origin}>{entry.origin.replace(/^https:\/\//, '')}</span>
            {entry.source === 'saved' ? (
              <button type="button" className="inline-flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-btn)] text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-50" aria-label={`Stop allowing ${entry.origin}`} title="Remove" disabled={busy} onClick={() => void removeAllowed(entry.origin)}>
                <X size={14} aria-hidden="true" />
              </button>
            ) : (
              <span className="shrink-0 text-[11px] text-muted">set at install</span>
            )}
          </li>
        ))}
      </ul>
      {failure && <span data-testid="reg-allowed-error" className="block pb-2 text-[12px] text-danger">{failure}</span>}
    </details>
  );
}
