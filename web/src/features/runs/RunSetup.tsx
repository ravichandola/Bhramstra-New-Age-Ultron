import { Button, Field, Input, RadioCard, RadioCardGroup } from '@bhramastra/ui';
import { useState } from 'react';
import { MAX_PARALLEL, parallelCount } from '../../domain/runRequests';
import type { SharedSuite } from '../../domain/suite';

/** Which tests of a suite to run, and whether one by one or side by side. */
export function RunSetup({ suite, testCaseIds, titles, disabled, onRun }: {
  suite: SharedSuite;
  /** The test cases switched on in the suite, in run order. */
  testCaseIds: string[];
  titles: ReadonlyMap<string, string>;
  disabled: boolean;
  /** `ids` null means the whole suite. */
  onRun: (ids: string[] | null, workers: number) => void;
}) {
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [parallel, setParallel] = useState(false);
  const [wanted, setWanted] = useState('2');
  const chosen = testCaseIds.filter((id) => !left.has(id));
  const workers = parallel && chosen.length > 1 ? parallelCount(Number(wanted), chosen.length) : 1;

  const toggle = (id: string) => {
    const next = new Set(left);
    if (!next.delete(id)) next.add(id);
    setLeft(next);
  };

  return (
    <div className="flex flex-col gap-4" data-testid="run-setup">
      <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
        <legend className="mb-1 p-0 text-[13px] font-semibold">Test cases</legend>
        {testCaseIds.map((id) => (
          <label key={id} className="flex cursor-pointer items-center gap-2.5 py-1">
            <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={!left.has(id)} onChange={() => toggle(id)} />
            {titles.get(id) ?? id}
          </label>
        ))}
      </fieldset>

      <RadioCardGroup aria-label="How to run" value={parallel ? 'parallel' : 'sequential'} onValueChange={(v) => setParallel(v === 'parallel')}>
        <RadioCard value="sequential" label="Sequential" description="One test after another, in suite order." />
        <RadioCard value="parallel" label="Parallel" description="Several tests at once. Only for tests that do not depend on each other." />
      </RadioCardGroup>

      {parallel && (
        <Field label="How many at a time" id={`workers-${suite.id}`} hint={`2 to ${Math.min(MAX_PARALLEL, Math.max(2, chosen.length))}. Each one opens its own browser.`} className="max-w-[260px]">
          <Input type="number" min={2} max={MAX_PARALLEL} value={wanted} onChange={(e) => setWanted(e.target.value)} />
        </Field>
      )}

      <Button
        variant="primary"
        className="self-start"
        disabled={disabled || chosen.length === 0}
        onClick={() => onRun(chosen.length === testCaseIds.length ? null : chosen, workers)}
      >
        {`Start ${chosen.length} ${chosen.length === 1 ? 'test' : 'tests'}${workers > 1 ? `, ${workers} at a time` : ''}`}
      </Button>
    </div>
  );
}
