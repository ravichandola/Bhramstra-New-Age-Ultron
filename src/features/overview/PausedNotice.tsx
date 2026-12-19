import { AlertTriangle } from 'lucide-react';

/** Says why a recording paused when the person did not press Pause, and what to do about it. */
export function PausedNotice({ reason, origin }: { reason: 'tab-closed' | null; origin?: string }) {
  if (reason !== 'tab-closed') return null;
  return (
    <section
      role="status"
      data-testid="paused-notice"
      className="flex items-start gap-2 rounded-[var(--radius-btn)] border border-warning/35 bg-warning/10 px-3 py-2.5 text-[12.5px] text-text"
    >
      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
      <div className="min-w-0">
        <p className="m-0 font-semibold">The recorded tab was closed</p>
        <p className="m-0 mt-0.5 text-muted">
          Recording is paused and your steps are kept. Open {origin ? <span className="break-all">{origin}</span> : 'the page'} again, then press Resume. Or press Stop to keep what you have.
        </p>
      </div>
    </section>
  );
}
