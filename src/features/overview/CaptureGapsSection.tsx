import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { CaptureGap } from '../../types/session';

interface CaptureGapsSectionProps {
  gaps: CaptureGap[];
}

/** The inside of the Capture gaps section. */
export function CaptureGapsSection({ gaps }: CaptureGapsSectionProps) {
  return (
    <div>
        {gaps.length === 0 ? (
          <div
            data-testid="gaps-zero-state"
            className="flex items-center gap-2 text-[12.5px] text-success"
          >
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>No coverage gaps recorded</span>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="gaps-list">
            {gaps.map((gap) => (
              <li
                key={gap.id}
                className="flex items-start gap-2 rounded-[var(--radius-btn)] border border-warning/30 bg-warning/10 px-3 py-2 text-[12.5px] text-text"
              >
                <AlertTriangle
                  size={15}
                  className="mt-0.5 shrink-0 text-warning"
                  aria-hidden="true"
                />
                <span>{gap.reason}</span>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
