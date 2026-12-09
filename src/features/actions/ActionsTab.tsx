import { EmptyState, PAGE_SUBTITLE } from '../ui/EmptyState';
import { ArrowUpDown, MousePointerClick, Trash2 } from 'lucide-react';
import { confirmAndDelete } from '../../shared/confirm';
import { useMemo, useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';
import type { ActionKind, CaptureGap } from '../../types/session';
import { ExternalOriginBanner } from '../overview/ExternalOriginBanner';
import { ActionRow } from './ActionRow';
import { VirtualizedActionList } from './VirtualizedActionList';

type FilterKind = 'all' | ActionKind;
type SortOrder = 'oldest' | 'newest';

const VIRTUALIZE_THRESHOLD = 200;
const EMPTY_GAPS: CaptureGap[] = [];

/** The recorded steps, shown inside the Record tab: live while recording, and as the finished list after Stop. */
export function StepsPanel() {
  const actions = useSessionStore((state) => state.actions);
  const resetSession = useSessionStore((state) => state.resetSession);
  const checkpointCount = useSessionStore((state) => state.checkpoints.length);
  const live = useSessionStore((state) => state.session?.status === 'recording' || state.session?.status === 'paused');
  const gaps = useSessionStore((state) => state.session?.gaps ?? EMPTY_GAPS);
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('oldest');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const visibleActions = useMemo(() => {
    const filtered =
      filterKind === 'all'
        ? actions
        : actions.filter((action) => action.kind === filterKind);
    return sortOrder === 'oldest' ? filtered : [...filtered].reverse();
  }, [actions, filterKind, sortOrder]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <section id="steps-section" aria-labelledby="steps-heading" className="flex scroll-mt-3 flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 id="steps-heading" className="m-0 text-[15px] font-bold text-text">
            Steps ({actions.length})
          </h2>
          <p className={PAGE_SUBTITLE}>
            {visibleActions.length} of {actions.length} shown. Tap a step for details.
          </p>
        </div>
        {actions.length > 0 && (
          <button
            type="button"
            disabled={live}
            data-testid="actions-clear-all"
            title={live ? 'Stop recording to clear the session' : 'Delete every step in this session'}
            onClick={() => void confirmAndDelete({
              title: 'Delete all steps?',
              description: 'The whole recorded session is cleared.',
              details: [`${actions.length} recorded ${actions.length === 1 ? 'step' : 'steps'}`, `${checkpointCount} ${checkpointCount === 1 ? 'checkpoint' : 'checkpoints'}`],
              confirmLabel: 'Delete all steps',
            }, resetSession, 'All steps deleted')}
            className="btn-ghost inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 text-[11.5px] font-semibold text-muted hover:border-danger/50 hover:text-danger disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Trash2 size={13} aria-hidden="true" />
            Clear all
          </button>
        )}
      </div>

      <ExternalOriginBanner gaps={gaps} />

      <div className="flex items-center gap-2">
        <label htmlFor="action-filter-select" className="sr-only">
          Filter actions by type
        </label>
        <select
          id="action-filter-select"
          data-testid="actions-filter"
          value={filterKind}
          onChange={(e) => setFilterKind(e.target.value as FilterKind)}
          className="min-h-[44px] flex-1 rounded-[var(--radius-btn)] border border-line bg-card px-3 text-[13px] text-text"
        >
          <option value="all">All types</option>
          <option value="click">Clicks</option>
          <option value="input">Inputs</option>
          <option value="hover">Hovers</option>
          <option value="navigation">Navigations</option>
          <option value="checkpoint">Checkpoints</option>
        </select>

        <button
          type="button"
          data-testid="actions-sort"
          onClick={() =>
            setSortOrder((prev) => (prev === 'oldest' ? 'newest' : 'oldest'))
          }
          className="theme-surface inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-card px-3 text-[12.5px] font-medium text-text hover:border-accent"
        >
          <ArrowUpDown size={14} aria-hidden="true" />
          <span>{sortOrder === 'oldest' ? 'Oldest first' : 'Newest first'}</span>
        </button>
      </div>

      {visibleActions.length === 0 ? (
        <EmptyState
          testId="actions-empty"
          icon={MousePointerClick}
          title={actions.length === 0 ? 'Waiting for your first step' : 'No steps match this filter'}
          hint={actions.length === 0 ? 'Use your app and every click, input and page change shows up here.' : 'Try another type or clear the filter.'}
        />
      ) : visibleActions.length > VIRTUALIZE_THRESHOLD ? (
        <VirtualizedActionList
          actions={visibleActions}
          expandedIds={expandedIds}
          onToggle={toggleExpand}
        />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="actions-list">
          {visibleActions.map((action) => (
            <li key={action.id}>
              <ActionRow
                action={action}
                expanded={expandedIds.has(action.id)}
                onToggle={toggleExpand}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
