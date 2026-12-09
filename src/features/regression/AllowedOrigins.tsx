import { ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import { blockedOriginOf } from '../../regression/protocol';
import { useRegressionStore } from '../../store/useRegressionStore';

const smallBtn =
  'inline-flex min-h-[36px] items-center justify-center rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[12.5px] font-semibold text-text hover:border-accent disabled:opacity-50';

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
        <button type="button" className={smallBtn} data-testid="reg-allow-origin" onClick={() => setConfirming(true)}>
          Allow {origin}…
        </button>
      ) : (
        <div className="flex flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-bg/60 p-2.5 text-text" data-testid="reg-allow-confirm">
          <p className="m-0 text-[12.5px]">
            Let the companion run automated tests, including logins you type, against <strong>{origin}</strong>? Only allow sites you own or have permission to test.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className={smallBtn}
              data-testid="reg-allow-confirm-yes"
              disabled={busy}
              onClick={() => void allowOrigin(origin).then((ok) => { if (ok) setConfirming(false); })}
            >
              {busy ? 'Allowing…' : 'Allow'}
            </button>
            <button type="button" className={smallBtn} data-testid="reg-allow-confirm-no" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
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
    <div className="flex flex-col gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg/40 p-3" data-testid="reg-allowed">
      <h3 className="m-0 flex items-center gap-1.5 text-[12px] font-semibold text-muted">
        <ShieldAlert size={13} aria-hidden="true" /> Public addresses the companion may test
      </h3>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {allowed.map((entry) => (
          <li key={entry.origin} className="flex items-center justify-between gap-2 text-[12.5px] text-text" data-testid={`reg-allowed-${entry.origin}`}>
            <span className="min-w-0 truncate">{entry.origin}</span>
            {entry.source === 'saved' ? (
              <button type="button" className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-danger disabled:opacity-50" aria-label={`Stop allowing ${entry.origin}`} disabled={busy} onClick={() => void removeAllowed(entry.origin)}>
                <X size={13} aria-hidden="true" /> Remove
              </button>
            ) : (
              <span className="text-[11.5px] text-muted">set at install</span>
            )}
          </li>
        ))}
      </ul>
      {failure && <span data-testid="reg-allowed-error" className="text-[12px] text-danger">{failure}</span>}
    </div>
  );
}
