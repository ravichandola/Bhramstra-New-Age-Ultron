import { AlertTriangle, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { CaptureGap } from '../../types/session';

/**
 * Notice for every off-app origin or embedded frame seen while recording. One line until opened: the first reason is
 * still readable in the line, the button shows all of them and hides them again.
 */
export function ExternalOriginBanner({ gaps }: { gaps: CaptureGap[] }) {
  const [open, setOpen] = useState(false);
  // A site that is recorded now (it was turned away earlier, then followed) is not "outside the app" any more.
  const followedNow = new Set(gaps.filter((gap) => gap.followed && gap.externalOrigin).map((gap) => gap.externalOrigin));
  const external = gaps.filter((gap) => gap.externalOrigin && !gap.followed && !followedNow.has(gap.externalOrigin));
  if (external.length === 0) return null;
  const first = external[0]!;
  return (
    <section
      role="alert"
      data-testid="external-origin-banner"
      className="rounded-[var(--radius-btn)] border border-warning/35 bg-warning/10 text-[12.5px] text-text"
    >
      <button
        type="button"
        aria-expanded={open}
        data-testid="external-origin-toggle"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[40px] w-full items-center gap-2 px-3 py-2 text-left"
      >
        <AlertTriangle size={15} className="shrink-0 text-warning" aria-hidden="true" />
        <span className="shrink-0 font-semibold">Outside your app{external.length > 1 ? ` (${external.length})` : ''}</span>
        {!open && <span className="min-w-0 flex-1 truncate text-muted">{first.reason}</span>}
        <ChevronDown size={15} aria-hidden="true" className={`ml-auto shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <ul hidden={!open} className="m-0 flex list-none flex-col gap-1.5 border-t border-warning/25 px-3 py-2.5 p-0">
        {external.map((gap) => (
          <li key={gap.id} className="[overflow-wrap:anywhere]">{gap.reason}</li>
        ))}
      </ul>
    </section>
  );
}
