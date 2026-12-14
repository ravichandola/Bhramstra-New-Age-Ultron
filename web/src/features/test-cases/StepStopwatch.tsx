import { Button, cx } from '@bhramastra/ui';
import { Timer } from 'lucide-react';
import { stepWait, waitChoices, waitText, type StepWait } from '../../shared-kernel/testCases';

/**
 * The stopwatch above a step in the diagram: shows its wait and, when the test can be edited, sets it. A step
 * that gets its first wait here gets a pause, which is what a stopwatch suggests.
 */
export function StepStopwatch({ index, wait, open, onToggle, onChange }: {
  index: number;
  wait: StepWait;
  open: boolean;
  onToggle?: () => void;
  onChange?: (wait: StepWait) => void;
}) {
  const { timeoutSec, waitFixed } = wait;
  const fixed = timeoutSec ? waitFixed === true : true;
  const face = cx(
    'flex h-7 items-center gap-1 rounded-full border bg-card px-2 text-[11.5px] font-semibold shadow-sm',
    timeoutSec ? 'border-accent text-accent-text' : 'border-line text-muted',
  );
  const shown = (
    <>
      <Timer size={13} aria-hidden="true" />
      {timeoutSec ? `${waitFixed ? '' : '≤ '}${timeoutSec}s` : null}
    </>
  );
  if (!onToggle || !onChange) return <span className={face} title={waitText(wait)} data-testid={`flow-wait-${index}`}>{shown}</span>;
  return (
    <>
      <button type="button" className={cx(face, 'cursor-pointer hover:border-accent hover:text-accent-text')} aria-label={`Wait for step ${index + 1}: ${waitText(wait)}`} title={waitText(wait)} aria-expanded={open} data-testid={`flow-wait-${index}`} onClick={onToggle}>
        {shown}
      </button>
      {open && (
        <div data-nopan className="absolute top-8 right-0 flex w-60 flex-col gap-1.5 rounded-[var(--radius-btn)] border border-line bg-card p-2 shadow-lg">
          <div className="grid grid-cols-2 gap-1" role="group" aria-label="Kind of wait">
            {([['Always pause', true], ['Wait up to', false]] as const).map(([text, kind]) => (
              <Button key={text} size="small" variant={fixed === kind ? 'primary' : undefined} aria-pressed={fixed === kind} disabled={!timeoutSec && !kind} onClick={() => onChange(stepWait(timeoutSec, kind))}>{text}</Button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1" role="group" aria-label="Seconds">
            {waitChoices(timeoutSec).map((sec) => (
              <Button key={sec} size="small" variant={timeoutSec === sec ? 'primary' : undefined} aria-pressed={timeoutSec === sec} data-testid={`flow-wait-${index}-${sec}`} onClick={() => onChange(stepWait(sec, fixed))}>{sec} sec</Button>
            ))}
          </div>
          <Button size="small" disabled={!timeoutSec} onClick={() => onChange(stepWait(undefined, false))}>No wait</Button>
        </div>
      )}
    </>
  );
}
