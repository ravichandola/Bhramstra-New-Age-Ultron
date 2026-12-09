import { AlertTriangle } from 'lucide-react';
import type { CaptureGap } from '../../types/session';

/** Always-visible notice for every off-app origin or embedded frame seen while recording. */
export function ExternalOriginBanner({ gaps }: { gaps: CaptureGap[] }) {
  const external = gaps.filter((gap) => gap.externalOrigin);
  if (external.length === 0) return null;
  return (
    <section
      role="alert"
      data-testid="external-origin-banner"
      className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 px-3.5 py-3 text-[12.5px] text-text"
    >
      <h2 className="m-0 flex items-center gap-2 text-[13px] font-semibold">
        <AlertTriangle size={15} className="shrink-0 text-warning" aria-hidden="true" />
        Outside your app
      </h2>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {external.map((gap) => (
          <li key={gap.id} className="[overflow-wrap:anywhere]">{gap.reason}</li>
        ))}
      </ul>
    </section>
  );
}
