import { Loader2, Sparkles } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { cleanTags } from '../../ai/sessionSummarizer';
import { isLabelable } from '../../ai/stepLabeler';
import { AI_USABLE } from '../../ai/types';
import { useAiStore, type AiTask } from '../../store/useAiStore';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';

const STATUS_TEXT = {
  checking: 'Checking on-device AI…',
  unsupported: 'On-device AI is not available in this browser. Names stay as recorded.',
  unavailable: 'This device cannot run the on-device model. Names stay as recorded.',
  downloadable: 'Runs on your device. First use downloads a model (one time).',
  downloading: 'The on-device model is downloading…',
  available: 'Runs on your device. Typed values are never sent.',
} as const;

const FIELD = 'w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[12px] text-text focus-visible:outline focus-visible:outline-accent';

/** One button for every AI feature: idle label, busy label with progress, shared styling. */
function AiActionButton({ task, idleLabel, busyLabel, testId, disabled, onClick }: {
  task: AiTask;
  idleLabel: string;
  busyLabel: string;
  testId: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const status = useAiStore((s) => s.status);
  const activeTask = useAiStore((s) => s.task);
  const progress = useAiStore((s) => s.progress);
  const busy = status === 'downloading' || status === 'working';
  const mine = busy && activeTask === task;
  const percent = Math.round(progress * 100);
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={busy || disabled}
      onClick={onClick}
      className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-accent bg-transparent px-3 text-[13px] font-semibold text-accent-text hover:bg-accent/10 disabled:opacity-45"
    >
      {mine ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
      {mine ? (status === 'downloading' ? `Downloading model… ${percent}%` : `${busyLabel} ${percent}%`) : idleLabel}
    </button>
  );
}

function Control({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-2">{children}</div>;
}

function StepNamesControl({ actions }: { actions: readonly ActionItem[] }) {
  const appliedCount = useAiStore((s) => actions.filter((a) => s.labels[a.id]).length);
  const generateLabels = useAiStore((s) => s.generateLabels);
  const clearLabels = useAiStore((s) => s.clearLabels);
  return (
    <Control>
      <AiActionButton
        task="labels"
        testId="ai-generate-btn"
        idleLabel={appliedCount > 0 ? 'Refresh step names with AI' : 'Polish step names with AI'}
        busyLabel="Naming steps…"
        disabled={!actions.some(isLabelable)}
        onClick={() => void generateLabels(actions)}
      />
      {appliedCount > 0 && (
        <p role="status" data-testid="ai-applied" className="m-0 flex items-center justify-between gap-2 text-[12px] text-success">
          {appliedCount} step name{appliedCount === 1 ? '' : 's'} polished in exports
          <button type="button" onClick={clearLabels} className="text-[12px] text-muted underline hover:text-text">Use recorded names</button>
        </p>
      )}
    </Control>
  );
}

function SummaryControl({ session, actions, checkpoints }: {
  session: RecordingSession;
  actions: readonly ActionItem[];
  checkpoints: readonly CheckpointItem[];
}) {
  const stored = useAiStore((s) => (s.summary?.sessionId === session.id ? s.summary.value : null));
  const generateSummary = useAiStore((s) => s.generateSummary);
  const editSummary = useAiStore((s) => s.editSummary);
  const clearSummary = useAiStore((s) => s.clearSummary);
  return (
    <Control>
      <AiActionButton
        task="summary"
        testId="ai-summary-btn"
        idleLabel={stored ? 'Regenerate title & summary' : 'Suggest test title & summary'}
        busyLabel="Summarizing…"
        disabled={actions.length === 0}
        onClick={() => void generateSummary(session, actions, checkpoints)}
      />
      {stored && (
        <div data-testid="ai-summary" className="flex min-w-0 flex-col gap-2">
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
            Test title
            <input data-testid="ai-summary-title" className={FIELD} value={stored.title}
              onChange={(e) => editSummary(session.id, { ...stored, title: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
            Summary
            <textarea data-testid="ai-summary-text" rows={3} className={FIELD} value={stored.summary}
              onChange={(e) => editSummary(session.id, { ...stored, summary: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
            Tags (comma separated)
            <input data-testid="ai-summary-tags" key={stored.tags.join(',')} className={FIELD} defaultValue={stored.tags.join(', ')}
              onBlur={(e) => editSummary(session.id, { ...stored, tags: cleanTags(e.target.value) })} />
          </label>
          <button type="button" onClick={clearSummary} className="self-start text-[12px] text-muted underline hover:text-text">Remove title &amp; summary</button>
        </div>
      )}
    </Control>
  );
}

/** Optional on-device AI helpers for the Functional Report. Nothing else depends on them being available. */
export function AiAssistSection({ session, actions, checkpoints }: {
  session: RecordingSession;
  /** Recorded (un-polished) actions; the store overlays AI names itself. */
  actions: readonly ActionItem[];
  checkpoints: readonly CheckpointItem[];
}) {
  const availability = useAiStore((s) => s.availability);
  const error = useAiStore((s) => s.error);
  const refreshAvailability = useAiStore((s) => s.refreshAvailability);

  useEffect(() => {
    void refreshAvailability();
  }, [refreshAvailability]);

  return (
    <div data-testid="ai-assist" className="flex min-w-0 flex-col gap-2.5">
      <p data-testid="ai-status" className="m-0 text-[12px] text-muted">{STATUS_TEXT[availability]}</p>
      {AI_USABLE.has(availability) && (
        <>
          <StepNamesControl actions={actions} />
          <SummaryControl session={session} actions={actions} checkpoints={checkpoints} />
        </>
      )}
      {error && <p role="alert" data-testid="ai-error" className="m-0 text-[12px] text-danger [overflow-wrap:anywhere]">{error}</p>}
    </div>
  );
}
