import { Field, Select } from '@bhramastra/ui';
import { stepWait, waitChoices, type StepWait } from '../../shared-kernel/testCases';

/** How long a slow step waits, and what kind of wait it is. */
export function StepWaitField({ id, testId, value, onChange }: {
  id: string;
  testId: string;
  value: StepWait;
  onChange: (wait: StepWait) => void;
}) {
  const { timeoutSec, waitFixed } = value;
  return (
    <Field label="Extra wait" id={id} hint={waitFixed ? 'Pauses this long before the step, like page.waitForTimeout.' : 'For a slow element, page load or reload.'}>
      <div className="flex gap-2">
        <Select id={id} data-testid={testId} value={String(timeoutSec ?? '')} onChange={(e) => onChange(stepWait(e.target.value, timeoutSec ? waitFixed === true : true))}>
          <option value="">None</option>
          {waitChoices(timeoutSec).map((sec) => <option key={sec} value={sec}>{sec} sec</option>)}
        </Select>
        {timeoutSec ? (
          <Select aria-label="Kind of wait" data-testid={`${testId}-kind`} value={waitFixed ? 'pause' : 'limit'} onChange={(e) => onChange(stepWait(timeoutSec, e.target.value === 'pause'))}>
            <option value="pause">Always pause</option>
            <option value="limit">Wait up to</option>
          </Select>
        ) : null}
      </div>
    </Field>
  );
}
