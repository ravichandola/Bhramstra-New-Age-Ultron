import { Button } from '@bhramastra/ui';
import { AlertTriangle } from 'lucide-react';
import { limitStatus } from '../../regression/limits';

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * While recording: at 80% of what one test case can hold, say so and offer to carry on in a new recording.
 * `maxSteps` is the step cap the companion allows (500 for an older one, 2,000 otherwise).
 */
export function RecordingLimitBanner({
  items,
  maxSteps,
  companionOutdated,
  disabled,
  onSplit,
}: {
  /** Actions and checkpoints recorded so far. */
  items: number;
  maxSteps?: number;
  /** The companion is too old for long test cases. */
  companionOutdated?: boolean;
  disabled?: boolean;
  onSplit: () => void;
}) {
  const worst = limitStatus({ steps: items, items, maxSteps })
    .filter((s) => s.level !== 'ok')
    .sort((a, b) => a.max - b.max)[0];
  if (!worst) return null;
  return (
    <section
      role="status"
      data-testid="recording-limit-banner"
      className="flex flex-col gap-2 rounded-[var(--radius-btn)] border border-warning/35 bg-warning/10 px-3 py-2.5 text-[12.5px] text-text"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0">
          <p className="m-0 font-semibold">
            {worst.level === 'over' ? 'Too long to run as one test' : 'Long recording'}: {fmt(worst.used)} of {fmt(worst.max)} steps
          </p>
          <p className="m-0 mt-0.5 text-muted">
            {worst.level === 'over'
              ? 'Split it so each part can run.'
              : 'Split it before it gets too long to run as one test.'}{' '}
            The new part starts in a fresh browser, signed in only.
            {companionOutdated ? ' Update the companion to run long test cases.' : ''}
          </p>
        </div>
      </div>
      <Button size="small" disabled={disabled} data-testid="split-here-btn" onClick={onSplit}>
        Split here
      </Button>
    </section>
  );
}
