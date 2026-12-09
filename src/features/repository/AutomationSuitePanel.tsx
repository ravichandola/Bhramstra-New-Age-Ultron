import { useMemo, useState } from 'react';
import { isRunnable } from '../../regression/suite';
import { useRegressionStore } from '../../store/useRegressionStore';
import { useSuiteStore } from '../../store/useSuiteStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { RegressionPanel } from '../regression/RegressionPanel';
import { CasePicker } from './CasePicker';
import { SuitePicker } from './SuitePicker';

/** Automation suites: club authorized, recorded test cases into a suite and run it with Playwright. */
export function AutomationSuitePanel() {
  const testCases = useTestCaseStore((s) => s.testCases);
  const suites = useSuiteStore((s) => s.suites);
  const suite = useSuiteStore((s) => s.suite);
  const { select, create, rename, removeSuite, addCases } = useSuiteStore.getState();
  const phase = useRegressionStore((s) => s.phase);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = phase === 'starting' || phase === 'running' || phase === 'stopping';

  const candidates = useMemo(() => {
    const inSuite = new Set(suite?.items.map((i) => i.testCaseId));
    return testCases
      .filter((t) => t.status === 'approved' && !inSuite.has(t.id))
      .map((t) => ({
        id: t.id,
        title: t.title,
        steps: t.steps.filter((s) => s.included).length,
        ...(isRunnable(t) ? {} : { blocked: 'No stored recording. Record it again and authorize it to run it here.' }),
      }));
  }, [testCases, suite]);

  return (
    <section aria-label="Automation suite" data-testid="automation-section" className="flex flex-col gap-3">
      <SuitePicker
        kind="automation"
        suites={suites.map((s) => ({ id: s.id, name: s.name, count: s.items.length }))}
        activeId={suite?.id ?? null}
        disabled={busy}
        error={problem}
        canDelete={suites.length > 1}
        onSelect={(id) => {
          setProblem(null);
          useRegressionStore.getState().reset();
          select(id);
        }}
        onCreate={async (name) => {
          const id = await create(name);
          setProblem(id ? null : 'Give the suite a name.');
          if (id) useRegressionStore.getState().reset();
          return id;
        }}
        onRename={async (name) => {
          if (!name.trim()) {
            setProblem('Give the suite a name.');
            return;
          }
          setProblem(null);
          await rename(name);
        }}
        onDelete={removeSuite}
      />
      {suite && (
        <>
          <CasePicker kind="automation" candidates={candidates} disabled={busy} onAdd={addCases} />
          <RegressionPanel />
        </>
      )}
    </section>
  );
}
