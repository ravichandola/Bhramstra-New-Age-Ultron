import { Loader2, Sparkles } from 'lucide-react';
import { useAiStore, type AiTask } from '../../store/useAiStore';

/** One button for every AI feature: idle label, busy label with progress, shared styling. */
export function AiActionButton({ task, idleLabel, busyLabel, testId, disabled, onClick }: {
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
