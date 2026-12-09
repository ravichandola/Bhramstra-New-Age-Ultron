import { Loader2, Sparkles } from 'lucide-react';
import { useEffect } from 'react';
import { isLabelable, type LabelableAction } from '../../ai/stepLabeler';
import { AI_USABLE } from '../../ai/types';
import { useAiLabelStore } from '../../store/useAiLabelStore';

const STATUS_TEXT = {
  checking: 'Checking on-device AI…',
  unsupported: 'On-device AI is not available in this browser. Step names stay as recorded.',
  unavailable: 'This device cannot run the on-device model. Step names stay as recorded.',
  downloadable: 'Runs on your device. First use downloads a model (one time).',
  downloading: 'The on-device model is downloading…',
  available: 'Rewrites technical step names into plain English. Runs on your device; typed values are never sent.',
} as const;

/** Optional "polish step names" control. Hidden-by-design when the browser cannot run the model: nothing else depends on it. */
export function AiStepNamesPanel({ actions }: { actions: readonly LabelableAction[] }) {
  const { availability, status, progress, error, labels, refreshAvailability, generate, clear } = useAiLabelStore();

  useEffect(() => {
    void refreshAvailability();
  }, [refreshAvailability]);

  const busy = status === 'downloading' || status === 'labeling';
  const appliedCount = actions.filter((a) => labels[a.id]).length;
  const canRun = AI_USABLE.has(availability) && actions.some(isLabelable);

  return (
    <div data-testid="ai-step-names" className="flex min-w-0 flex-col gap-2">
      <p data-testid="ai-status" className="m-0 text-[12px] text-muted">{STATUS_TEXT[availability]}</p>
      {canRun && (
        <button
          type="button"
          data-testid="ai-generate-btn"
          disabled={busy}
          onClick={() => void generate(actions)}
          className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-accent bg-transparent px-3 text-[13px] font-semibold text-accent-text hover:bg-accent/10 disabled:opacity-45"
        >
          {busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
          {status === 'downloading'
            ? `Downloading model… ${Math.round(progress * 100)}%`
            : status === 'labeling'
              ? `Naming steps… ${Math.round(progress * 100)}%`
              : appliedCount > 0 ? 'Refresh step names with AI' : 'Polish step names with AI'}
        </button>
      )}
      {appliedCount > 0 && (
        <p role="status" data-testid="ai-applied" className="m-0 flex items-center justify-between gap-2 text-[12px] text-success">
          {appliedCount} step name{appliedCount === 1 ? '' : 's'} polished in exports
          <button type="button" onClick={clear} className="text-[12px] text-muted underline hover:text-text">Use recorded names</button>
        </p>
      )}
      {error && <p role="alert" data-testid="ai-error" className="m-0 text-[12px] text-danger [overflow-wrap:anywhere]">{error}</p>}
    </div>
  );
}
