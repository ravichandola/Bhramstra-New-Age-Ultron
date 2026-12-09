import { Crosshair } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';
import { CHECKPOINT_KIND_LABELS, CHECKPOINT_KINDS, kindNeedsValue } from '../../shared/checkpointKinds';
import type { CheckpointKind, PickedElement } from '../../types/session';

interface CheckpointComposerProps {
  onSubmitted: () => void;
}

export function CheckpointComposer({ onSubmitted }: CheckpointComposerProps) {
  const [kind, setKind] = useState<CheckpointKind>('visible');
  const [selector, setSelector] = useState('');
  const [picked, setPicked] = useState<PickedElement | null>(null);
  const [expectedValue, setExpectedValue] = useState('');

  const pickElement = useSessionStore((state) => state.pickElement);
  const addCheckpoint = useSessionStore((state) => state.addCheckpoint);

  const handlePickElement = async () => {
    const el = await pickElement();
    setPicked(el);
    setSelector(el.selector);
    if (!expectedValue && kindNeedsValue(kind)) {
      setExpectedValue(
        kind === 'url_matches' ? el.currentUrl : el.sampleText
      );
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await addCheckpoint({
      kind,
      selector,
      expectedValue: kindNeedsValue(kind) ? expectedValue : '',
      // Keep the stable locator and frame the tester actually picked.
      locator: picked?.selector === selector ? picked.locator : undefined,
      sourceTabId: picked?.selector === selector ? picked.sourceTabId : undefined,
      sourceFrameId: picked?.selector === selector ? picked.sourceFrameId : undefined,
    });
    setExpectedValue('');
    setSelector('');
    setPicked(null);
    onSubmitted();
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="theme-surface flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-card p-4"
      data-testid="checkpoint-form"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="cp-kind-select" className="text-[12px] font-medium text-muted">
          Checkpoint type
        </label>
        <select
          id="cp-kind-select"
          data-testid="cp-kind-select"
          value={kind}
          onChange={(e) => setKind(e.target.value as CheckpointKind)}
          className="min-h-[44px] rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] text-text"
        >
          {CHECKPOINT_KINDS.map((k) => (
            <option key={k} value={k}>{CHECKPOINT_KIND_LABELS[k]}</option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="pick-element-btn"
          onClick={() => void handlePickElement()}
          className="theme-surface inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[12.5px] font-medium text-text hover:border-accent"
        >
          <Crosshair size={14} aria-hidden="true" />
          <span>Pick element</span>
        </button>
        <span className="truncate font-mono text-[11.5px] text-muted">
          {selector || 'No element picked'}
        </span>
      </div>

      {kindNeedsValue(kind) && (
      <div className="flex flex-col gap-1">
        <label htmlFor="cp-expected-input" className="text-[12px] font-medium text-muted">
          Expected value
        </label>
        <input
          id="cp-expected-input"
          data-testid="cp-expected-input"
          type="text"
          value={expectedValue}
          onChange={(e) => setExpectedValue(e.target.value)}
          placeholder="e.g. Monthly Orders Summary or /orders"
          className="min-h-[44px] rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] text-text placeholder:text-muted"
        />
      </div>
      )}

      <button
        type="submit"
        data-testid="submit-checkpoint-btn"
        className="theme-surface min-h-[44px] w-full rounded-[var(--radius-btn)] bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95"
      >
        Add checkpoint
      </button>
    </form>
  );
}
