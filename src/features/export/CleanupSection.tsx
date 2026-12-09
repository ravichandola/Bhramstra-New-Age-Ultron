import { Undo2 } from 'lucide-react';
import { useMemo } from 'react';
import { AI_USABLE } from '../../ai/types';
import type { CleanupSuggestion } from '../../cleanup/detect';
import { useAiStore } from '../../store/useAiStore';
import { useCleanupStore } from '../../store/useCleanupStore';
import type { ActionItem } from '../../types/session';
import { AiActionButton } from './AiActionButton';
import { useAiAvailability } from './useAiAvailability';

const BUTTON = 'theme-surface inline-flex min-h-[32px] items-center rounded-[var(--radius-btn)] border px-2.5 text-[11.5px] font-medium focus-visible:outline focus-visible:outline-accent';

/** Redundant-step suggestions found by rules. Nothing is removed until the user accepts; AI only words the reasons. */
export function CleanupSection({ suggestions, recordedActions }: {
  suggestions: readonly CleanupSuggestion[];
  recordedActions: readonly ActionItem[];
}) {
  const decisions = useCleanupStore((s) => s.decisions);
  const decide = useCleanupStore((s) => s.decide);
  const undo = useCleanupStore((s) => s.undo);
  const reasons = useAiStore((s) => s.cleanupReasons);
  const generateCleanupReasons = useAiStore((s) => s.generateCleanupReasons);
  const availability = useAiAvailability();

  const inputValues = useMemo(() => new Map(recordedActions.map((a) => [a.id, a.inputValue])), [recordedActions]);

  if (suggestions.length === 0) {
    return <p data-testid="cleanup-empty" className="m-0 text-[12px] text-muted">No redundant steps found.</p>;
  }

  const pending = suggestions.filter((s) => !decisions[s.id]);
  const acceptedCount = suggestions.filter((s) => decisions[s.id] === 'accepted').length;

  return (
    <div data-testid="cleanup" className="flex min-w-0 flex-col gap-2">
      <p role="status" className="m-0 text-[12px] text-muted">
        {suggestions.length} step{suggestions.length === 1 ? '' : 's'} may be redundant.
        {acceptedCount > 0 && ` ${acceptedCount} removed from exports and replay.`} Nothing changes until you choose.
      </p>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {suggestions.map((s) => {
          const decision = decisions[s.id];
          return (
            <li key={s.id} data-testid={`cleanup-${s.id}`} className="theme-surface flex min-w-0 flex-col gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[12px]">
              <p className={`m-0 font-medium text-text [overflow-wrap:anywhere] ${decision === 'accepted' ? 'line-through opacity-60' : ''}`}>#{s.step} {s.label}</p>
              <p className="m-0 text-muted [overflow-wrap:anywhere]">{reasons[s.id] ?? s.reason}</p>
              <div className="flex items-center gap-2">
                {decision ? (
                  <>
                    <span className={decision === 'accepted' ? 'text-success' : 'text-muted'}>{decision === 'accepted' ? 'Removed from exports' : 'Kept'}</span>
                    <button type="button" aria-label={`Undo for step ${s.step}`} onClick={() => undo(s.id)} className={`${BUTTON} gap-1 border-line text-muted hover:text-text`}>
                      <Undo2 size={12} aria-hidden="true" />Undo
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" data-testid={`cleanup-accept-${s.id}`} onClick={() => decide([s.id], 'accepted')} className={`${BUTTON} border-accent text-accent-text hover:bg-accent/10`}>Remove step</button>
                    <button type="button" data-testid={`cleanup-reject-${s.id}`} onClick={() => decide([s.id], 'rejected')} className={`${BUTTON} border-line text-text hover:border-accent`}>Keep</button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {pending.length > 1 && (
        <button type="button" data-testid="cleanup-accept-all" onClick={() => decide(pending.map((s) => s.id), 'accepted')} className={`${BUTTON} self-start border-accent text-accent-text hover:bg-accent/10`}>
          Remove all {pending.length} suggested
        </button>
      )}
      {AI_USABLE.has(availability) && (
        <AiActionButton
          task="cleanup"
          testId="ai-cleanup-btn"
          idleLabel="Explain suggestions with AI"
          busyLabel="Explaining…"
          onClick={() => void generateCleanupReasons(suggestions.map((s) => ({ ...s, inputValue: inputValues.get(s.actionId) })))}
        />
      )}
    </div>
  );
}
