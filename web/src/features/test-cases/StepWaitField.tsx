import { Field, Input } from '@bhramastra/ui';
import { cleanStepWait, MAX_STEP_WAIT_SEC } from '../../shared-kernel/testCases';

/** How long a slow step may take; empty means the usual timeouts. */
export function StepWaitField({ id, testId, value, onChange }: {
  id: string;
  testId: string;
  value: number | undefined;
  onChange: (sec: number | undefined) => void;
}) {
  return (
    <Field label="Wait up to (seconds)" id={id} hint="For a slow element, page load or reload, for example 45.">
      <Input id={id} data-testid={testId} type="number" min={1} max={MAX_STEP_WAIT_SEC} placeholder="Usual" value={value ?? ''} onChange={(e) => onChange(cleanStepWait(e.target.value))} />
    </Field>
  );
}
