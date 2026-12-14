import { ThemedSelect } from '@bhramastra/ui';
import { stepWait, waitChoices, type StepWait } from '../../testcase/waits';

/** How long a slow step waits, and what kind of wait it is. */
export function StepWaitSelect({ step, disabled, onChange }: {
  step: StepWait & { step: number };
  disabled: boolean;
  onChange: (wait: StepWait) => void;
}) {
  return (
    <div className="flex flex-col gap-1 text-[12px] font-medium text-muted">
      Extra wait
      <div className="flex gap-2">
        <ThemedSelect id={`tc-wait-${step.step}`} testId={`tc-wait-${step.step}`} ariaLabel="Seconds to wait" disabled={disabled} value={String(step.timeoutSec ?? 'none')}
          options={[{ value: 'none', label: 'None' }, ...waitChoices(step.timeoutSec).map((sec) => ({ value: String(sec), label: `${sec} sec` }))]}
          onChange={(value) => onChange(stepWait(value, step.timeoutSec ? step.waitFixed === true : true))} />
        {step.timeoutSec ? (
          <ThemedSelect id={`tc-wait-kind-${step.step}`} testId={`tc-wait-kind-${step.step}`} ariaLabel="Kind of wait" disabled={disabled} value={step.waitFixed ? 'pause' : 'limit'}
            options={[{ value: 'pause', label: 'Always pause' }, { value: 'limit', label: 'Wait up to' }]}
            onChange={(value) => onChange(stepWait(step.timeoutSec, value === 'pause'))} />
        ) : null}
      </div>
      <span className="text-[11.5px] font-normal">{step.waitFixed ? 'Pauses this long before the step, like page.waitForTimeout.' : 'Carries on as soon as the element or page is ready.'}</span>
    </div>
  );
}
