import { GestureReview } from './GestureReview';
import { Badge } from '@bhramastra/ui';
import { LocatorReview } from './LocatorReview';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Keyboard,
  MousePointer,
  MousePointerClick,
  Trash2,
} from 'lucide-react';
import { confirmAndDelete } from '../../shared/confirm';
import { formatClockTime } from '../../store/timer';
import { useSessionStore } from '../../store/useSessionStore';
import { describeSignals, effectiveConfidence } from '../../testcase/clickReview';
import type { ActionItem, ActionKind } from '../../types/session';

interface ActionRowProps {
  action: ActionItem;
  expanded: boolean;
  onToggle: (id: string) => void;
}

function hostOfOrigin(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function ActionTypeIcon({ kind }: { kind: ActionKind }) {
  const props = { size: 15, className: 'shrink-0 text-accent-text', 'aria-hidden': true as const };
  switch (kind) {
    case 'click':
      return <MousePointerClick {...props} />;
    case 'input':
      return <Keyboard {...props} />;
    case 'hover':
      return <MousePointer {...props} />;
    case 'navigation':
      return <Compass {...props} />;
    case 'checkpoint':
      return <CheckCircle2 {...props} />;
  }
}

export function ActionRow({ action, expanded, onToggle }: ActionRowProps) {
  const deleteAction = useSessionStore((state) => state.deleteAction);
  const status = useSessionStore((state) => state.session?.status);
  const live = status === 'recording';
  return (
    <div className="theme-surface rounded-[var(--radius-card)] border border-line bg-card">
      <button
        type="button"
        aria-expanded={expanded}
        data-testid={`action-row-${action.step}`}
        onClick={() => onToggle(action.id)}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono text-[11.5px] text-muted">
            #{action.step}
          </span>
          <ActionTypeIcon kind={action.kind} />
          <span className="truncate text-[13px] font-medium text-text">
            {action.label}
          </span>
          {action.inferred && (
            <Badge
              tone={effectiveConfidence(action) === 'unsure' ? 'warning' : 'neutral'}
              size="small"
              className="shrink-0"
              data-testid={`action-confidence-${action.step}`}
              title={describeSignals(action.inferred.signals)}
            >
              {effectiveConfidence(action) === 'unsure' ? 'Unsure' : 'Likely'}
            </Badge>
          )}
          {action.pageFlow === 'site' && action.pageOrigin && (
            <span
              data-testid={`action-site-${action.step}`}
              title={`Recorded on another site: ${action.pageOrigin}`}
              className="max-w-[120px] shrink-0 truncate rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted"
            >
              {hostOfOrigin(action.pageOrigin)}
            </span>
          )}
          {action.externalOrigin && (
            <span
              data-testid={`action-external-${action.step}`}
              title={`Leads outside the app: ${action.externalOrigin}`}
              className="shrink-0 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[10.5px] font-medium text-text"
            >
              ⚠ External
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {action.pageName && (
            <span
              data-testid={`action-page-${action.step}`}
              className="max-w-[96px] truncate rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted"
            >
              {action.pageName}
            </span>
          )}
          <span className="font-mono text-[11.5px] tabular-nums text-muted">
            {formatClockTime(action.timestamp)}
          </span>
          {expanded ? (
            <ChevronDown size={14} className="text-muted" aria-hidden="true" />
          ) : (
            <ChevronRight size={14} className="text-muted" aria-hidden="true" />
          )}
        </div>
      </button>

      {expanded && (
        <dl
          data-testid={`action-details-${action.step}`}
          className="m-0 grid grid-cols-[76px_minmax(0,1fr)] gap-x-2 gap-y-1.5 border-t border-line bg-bg/60 px-3 py-2.5 text-[12px]"
        >
          {action.pageName && (
            <>
              <dt className="text-muted">Page</dt>
              <dd className="m-0 font-medium text-text">{action.pageName}</dd>
            </>
          )}
          {action.elementType && (
            <>
              <dt className="text-muted">Element</dt>
              <dd className="m-0 capitalize text-text">{action.elementType}</dd>
            </>
          )}
          {action.frameLabel && (
            <>
              <dt className="text-muted">Frame</dt>
              <dd className="m-0 font-mono text-[11.5px] text-text">
                {action.frameSelector && action.frameSelector !== action.frameLabel
                  ? `${action.frameLabel} (${action.frameSelector})`
                  : action.frameLabel}
              </dd>
            </>
          )}
          <dt className="text-muted">Selector</dt>
          <dd className="m-0 break-all font-mono text-[11.5px] text-text">
            {action.selector}
          </dd>
          <dt className="text-muted">Locator</dt>
          <dd className="m-0 min-w-0"><LocatorReview action={action} /></dd>
          {action.gesture && <><dt className="text-muted">Gesture</dt><dd className="m-0 min-w-0"><GestureReview action={action} /></dd></>}
          <dt className="text-muted">Duration</dt>
          <dd className="m-0 font-mono text-text">{action.durationMs} ms</dd>
          <dt className="text-muted">Result</dt>
          <dd className="m-0 text-text">{action.result}</dd>
          <dd className="col-span-2 m-0 mt-1 flex justify-end">
            <button
              type="button"
              disabled={live}
              data-testid={`action-delete-${action.step}`}
              title={live ? 'Pause or stop recording to delete steps' : undefined}
              onClick={() => void confirmAndDelete({
                title: `Delete step #${action.step}?`,
                description: 'This step is removed and the steps after it are renumbered.',
                details: [action.label],
                confirmLabel: 'Delete step',
              }, () => deleteAction(action.id), `Step #${action.step} deleted`)}
              className="btn-ghost inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-btn)] border border-danger/30 px-3 text-[12px] font-semibold text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 size={13} aria-hidden="true" />
              {live ? 'Pause to delete' : 'Delete step'}
            </button>
          </dd>
        </dl>
      )}
    </div>
  );
}
