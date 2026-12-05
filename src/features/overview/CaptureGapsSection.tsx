import * as Collapsible from '@radix-ui/react-collapsible';
import { AlertTriangle, CheckCircle2, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { CaptureGap } from '../../types/session';

interface CaptureGapsSectionProps {
  gaps: CaptureGap[];
}

export function CaptureGapsSection({ gaps }: CaptureGapsSectionProps) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="theme-surface rounded-[var(--radius-card)] border border-line bg-card"
    >
      <Collapsible.Trigger asChild>
        <button
          type="button"
          data-testid="capture-gaps-collapsible"
          className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-left text-[13.5px] font-semibold text-text"
        >
          <span>Capture gaps</span>
          <span className="flex items-center gap-2">
            <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 font-mono text-[12px] font-medium text-muted">
              {gaps.length}
            </span>
            <ChevronDown
              size={16}
              aria-hidden="true"
              className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </span>
        </button>
      </Collapsible.Trigger>

      <Collapsible.Content className="border-t border-line px-4 py-3">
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
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
