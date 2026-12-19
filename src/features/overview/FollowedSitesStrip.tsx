import { Button } from '@bhramastra/ui';
import { Globe } from 'lucide-react';
import type { CaptureGap } from '../../types/session';

const stoppedReason = (origin: string) => `Stopped recording on ${origin}`;

/** The other sites still being recorded: followed ones the user has not stopped, once each, in the order they were reached. */
export function followedSites(gaps: CaptureGap[]): string[] {
  const sites: string[] = [];
  for (const gap of gaps) {
    if (gap.followed && gap.externalOrigin && !sites.includes(gap.externalOrigin)) sites.push(gap.externalOrigin);
  }
  return sites.filter((origin) => !gaps.some((gap) => gap.reason.startsWith(stoppedReason(origin))));
}

const hostOf = (origin: string): string => {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
};

/** Live phase: says which other sites are being recorded, with a Stop for each. */
export function FollowedSitesStrip({ gaps, onStop, disabled }: { gaps: CaptureGap[]; onStop: (origin: string) => void; disabled?: boolean }) {
  const sites = followedSites(gaps);
  if (sites.length === 0) return null;
  return (
    <section data-testid="followed-sites-strip" aria-label="Other sites being recorded" className="flex flex-col gap-1.5">
      {sites.map((origin) => (
        <div key={origin} className="flex min-h-[40px] items-center gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-1.5 text-[12.5px] text-text">
          <Globe size={14} className="shrink-0 text-muted" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate" title={origin}>
            Also recording on <span className="font-semibold">{hostOf(origin)}</span>
          </span>
          <Button size="small" disabled={disabled} data-testid="stop-following-btn" aria-label={`Stop recording on ${hostOf(origin)}`} onClick={() => onStop(origin)}>
            Stop recording there
          </Button>
        </div>
      ))}
    </section>
  );
}
