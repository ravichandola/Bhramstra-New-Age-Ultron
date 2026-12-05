import { CheckCircle2, ChevronDown, ChevronRight, Clock } from 'lucide-react';
import { useState } from 'react';
import { formatClockTime } from '../../store/timer';
import type { ActionItem } from '../../types/session';

interface ActionTimelineProps {
  actions: ActionItem[];
}

export function ActionTimeline({ actions }: ActionTimelineProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const visibleActions = actions.slice(-8);

  return (
    <section
      aria-labelledby="timeline-heading"
      className="theme-surface rounded-[var(--radius-card)] border border-line bg-card p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="timeline-heading" className="text-[13.5px] font-semibold text-text">
          Actions ({actions.length})
        </h2>
        {actions.length > 0 && (
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
            Latest
          </span>
        )}
      </div>

      {visibleActions.length === 0 ? (
        <div
          data-testid="timeline-empty"
          className="flex flex-col items-center gap-1.5 rounded-[var(--radius-btn)] border border-dashed border-line px-4 py-6 text-center"
        >
          <Clock size={18} className="text-muted" aria-hidden="true" />
          <p className="m-0 text-[13px] font-medium text-text">
            Waiting for actions
          </p>
          <p className="m-0 text-[12px] text-muted">
            Steps will appear here as interactions are captured.
          </p>
        </div>
      ) : (
        <ol className="relative flex flex-col gap-2 pl-3 before:absolute before:bottom-3 before:left-[15px] before:top-3 before:w-px before:bg-line">
          {visibleActions.map((action, index) => {
            const isLatest = index === visibleActions.length - 1;
            const isHighlighted = isLatest || Boolean(action.verified);
            const isExpanded = expandedId === action.id;

            return (
              <li key={action.id} className="relative pl-5">
                <span
                  aria-hidden="true"
                  className={`absolute left-[1px] top-3.5 h-2.5 w-2.5 rounded-full border-2 ${
                    isHighlighted
                      ? 'border-accent bg-accent'
                      : 'border-line bg-card'
                  }`}
                />

                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() =>
                    setExpandedId((prev) => (prev === action.id ? null : action.id))
                  }
                  className={`theme-surface flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[var(--radius-btn)] border px-3 py-2 text-left ${
                    isHighlighted
                      ? 'border-accent/60 bg-bg'
                      : 'border-line/70 bg-transparent hover:border-line'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-[11px] text-muted">
                      #{action.step}
                    </span>
                    <span className="truncate text-[13px] font-medium text-text">
                      {action.label}
                    </span>
                    {action.pageName && (
                      <span
                        data-testid={`timeline-page-${action.step}`}
                        className="hidden shrink-0 rounded-full border border-line bg-card px-2 py-0.5 text-[10.5px] font-medium text-muted sm:inline-block"
                      >
                        {action.pageName}
                      </span>
                    )}
                    {action.verified && (
                      <CheckCircle2
                        size={14}
                        className="shrink-0 text-success"
                        aria-label="Verified"
                      />
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[11px] tabular-nums text-muted">
                      {formatClockTime(action.timestamp)}
                    </span>
                    {isExpanded ? (
                      <ChevronDown size={14} className="text-muted" aria-hidden="true" />
                    ) : (
                      <ChevronRight size={14} className="text-muted" aria-hidden="true" />
                    )}
                  </div>
                </button>

                {isExpanded && (
                  <div className="mt-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[12px]">
                    {(action.pageName || action.elementType || action.frameLabel) && (
                      <div className="mb-0.5 text-[11.5px] font-medium text-accent-text">
                        {[
                          action.pageName ? `Page: ${action.pageName}` : null,
                          action.elementType ? `Element: ${action.elementType}` : null,
                          action.frameLabel ? `Frame: ${action.frameLabel}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                    <div className="font-medium text-text">{action.result}</div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-muted">
                      {action.selector}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
