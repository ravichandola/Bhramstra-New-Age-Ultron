import { formatDurationMmSs } from '../../store/timer';
import type { CollectorState } from '../../types/session';

interface SessionDetailsCardProps {
  origin: string | null;
  entryRoute: string | null;
  activeDurationMs: number;
  collector: CollectorState;
}

export function SessionDetailsCard({
  origin,
  entryRoute,
  activeDurationMs,
  collector,
}: SessionDetailsCardProps) {
  return (
    <div>
      <div className="overflow-hidden rounded-[var(--radius-btn)] border border-line bg-bg">
        <table className="w-full border-collapse text-[13px]">
          <caption className="sr-only">Session metadata and active duration</caption>
          <tbody className="divide-y divide-line">
            <tr>
              <th scope="row" className="px-4 py-3 text-left font-normal text-muted">
                Origin
              </th>
              <td
                data-testid="detail-origin"
                className="px-4 py-3 text-right font-mono text-[12.5px] text-text"
              >
                {origin ?? '—'}
              </td>
            </tr>
            <tr>
              <th scope="row" className="px-4 py-3 text-left font-normal text-muted">
                Entry route
              </th>
              <td
                data-testid="detail-entry-route"
                className="px-4 py-3 text-right font-mono text-[12.5px] text-text"
              >
                {entryRoute ?? '—'}
              </td>
            </tr>
            <tr>
              <th scope="row" className="px-4 py-3 text-left font-normal text-muted">
                Active duration
              </th>
              <td
                data-testid="detail-duration"
                className="px-4 py-3 text-right font-mono text-[12.5px] tabular-nums text-text"
              >
                {formatDurationMmSs(activeDurationMs)}
              </td>
            </tr>
            <tr>
              <th scope="row" className="px-4 py-3 text-left font-normal text-muted">
                Collector
              </th>
              <td
                data-testid="detail-collector"
                className="px-4 py-3 text-right font-medium text-text"
              >
                {collector}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
