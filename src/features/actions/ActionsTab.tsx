import { EmptyState, ThemedSelect } from '@bhramastra/ui';
import { ArrowUpDown, MousePointerClick, Trash2 } from 'lucide-react';
import { confirmAndDelete } from '../../shared/confirm';
import { useMemo, useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';
import { unsureActions } from '../../testcase/clickReview';
import type { ActionKind } from '../../types/session';
import { ActionRow } from './ActionRow';
import { VirtualizedActionList } from './VirtualizedActionList';

type FilterKind = 'all' | ActionKind;
type SortOrder = 'oldest' | 'newest';

const VIRTUALIZE_THRESHOLD = 200;

/** The recorded steps, shown inside the Record tab: live while recording, and as the finished list after Stop. */
export function StepsPanel() {
  const actions = useSessionStore((state) => state.actions);
  const resetSession = useSessionStore((state) => state.resetSession);
  const checkpointCount = useSessionStore((state) => state.checkpoints.length);
  const live = useSessionStore((state) => state.session?.status === 'recording' || state.session?.status === 'paused');
  const deleteActions = useSessionStore((state) => state.deleteActions);
  const [needsReview, setNeedsReview] = useState(false);
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('oldest');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const unsure = useMemo(() => unsureActions(actions), [actions]);
  // Once the last unsure step is confirmed or deleted the filter has nothing left to show.
  const reviewing = needsReview && unsure.length > 0;

  const visibleActions = useMemo(() => {
    const byKind =
      filterKind === 'all'
        ? actions
        : actions.filter((action) => action.kind === filterKind);
    const filtered = reviewing ? unsureActions(byKind) : byKind;
    return sortOrder === 'oldest' ? filtered : [...filtered].reverse();
  }, [actions, filterKind, sortOrder, reviewing]);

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
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="m-0 text-[12.5px] text-muted">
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

      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <ThemedSelect
            id="action-filter-select"
            testId="actions-filter"
            ariaLabel="Filter actions by type"
            value={filterKind}
            options={[
              { value: 'all', label: 'All types' },
              { value: 'click', label: 'Clicks' },
              { value: 'input', label: 'Inputs' },
              { value: 'hover', label: 'Hovers' },
              { value: 'navigation', label: 'Navigations' },
              { value: 'checkpoint', label: 'Checkpoints' },
            ]}
            onChange={(value) => setFilterKind(value as FilterKind)}
          />
        </div>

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

      {unsure.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" data-testid="actions-review-bar">
          <button
            type="button"
            aria-pressed={reviewing}
            data-testid="actions-needs-review"
            onClick={() => setNeedsReview((on) => !on)}
            className="inline-flex min-h-[36px] items-center rounded-[var(--radius-btn)] border border-line bg-card px-3 text-[12px] font-medium text-text aria-pressed:border-accent hover:border-accent"
          >
            Needs review ({unsure.length})
          </button>
          <button
            type="button"
            disabled={live}
            data-testid="actions-delete-unsure"
            title={live ? 'Stop recording to delete steps' : 'Delete the clicks the recorder was unsure about'}
            onClick={() => void confirmAndDelete({
              title: `Delete ${unsure.length} unsure ${unsure.length === 1 ? 'click' : 'clicks'}?`,
              description: 'These clicks had no visible effect and nothing marked them as controls. The steps after them are renumbered.',
              details: unsure.slice(0, 5).map((a) => a.label),
              confirmLabel: 'Delete clicks',
            }, () => deleteActions(unsure.map((a) => a.id)), `${unsure.length} unsure ${unsure.length === 1 ? 'click' : 'clicks'} deleted`)}
            className="btn-ghost inline-flex min-h-[36px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 text-[11.5px] font-semibold text-muted hover:border-danger/50 hover:text-danger disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Trash2 size={13} aria-hidden="true" />
            Delete {unsure.length} unsure {unsure.length === 1 ? 'click' : 'clicks'}
          </button>
        </div>
      )}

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
    </div>
  );
}