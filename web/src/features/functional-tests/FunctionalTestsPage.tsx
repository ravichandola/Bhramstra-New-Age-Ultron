import { Button, Card, Field, Note, Select } from '@bhramastra/ui';
import { Play, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FunctionalRunnerError, type FunctionalRunner } from '../../application/ports';
import { useServices } from '../../application/services';
import {
  groupSpecs, isActive, isAll, specsToRequest, testsIn, toggleArea, type FunctionalRun, type FunctionalTag,
} from '../../domain/functionalTests';
import { when } from '../../domain/time';
import { useFeedback } from '../../shared/feedback';
import { H2, PageHead } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';
import { duration, ReportLink, RunResults, RunStatusBadge } from './RunResults';
import { useFunctionalRun } from './useFunctionalRun';

/**
 * Runs the functional regression suite on this computer. Only under `pnpm admin:dev`; the page is not in a build
 * (docs/admin-console.md, Functional tests).
 */
export function FunctionalTestsPage() {
  const { functional } = useServices();
  if (!functional) return <Note tone="error">Functional tests run only under <code>pnpm admin:dev</code>.</Note>;
  return <FunctionalTests runner={functional} />;
}

function FunctionalTests({ runner }: { runner: FunctionalRunner }) {
  const { confirm } = useFeedback();
  const specs = useLoad(() => runner.specs(), [runner]);
  const [history, setHistory] = useState<{ active: string | null; runs: FunctionalRun[] } | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [grep, setGrep] = useState<FunctionalTag | null>(null);
  const [headed, setHeaded] = useState(false);
  const [rebuild, setRebuild] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      const next = await runner.runs(30);
      setHistory(next);
      setHistoryError(null);
      setShown((current) => current ?? next.active ?? next.runs[0]?.id ?? null);
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : 'Could not read the runs.');
    }
  }, [runner]);
  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const view = useFunctionalRun(runner, shown, () => void loadHistory());
  const going = (view.run && isActive(view.run)) || !!history?.active;
  const all = useMemo(() => specs.data ?? [], [specs.data]);
  const groups = useMemo(() => groupSpecs(all), [all]);
  const chosen = new Set(selected);
  const count = testsIn(selected, all);

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      const run = await runner.start({ specs: specsToRequest(selected, all), grep, headed, rebuild });
      setShown(run.id);
      await loadHistory();
    } catch (e) {
      if (e instanceof FunctionalRunnerError && e.kind === 'busy' && e.active) setShown(e.active);
      setError(e instanceof Error ? e.message : 'The run did not start.');
    } finally {
      setStarting(false);
    }
  };

  const cancel = async () => {
    if (!view.run) return;
    const yes = await confirm({ title: 'Cancel this run?', text: 'The tests stop now. Results so far are kept.', confirm: 'Cancel run', kind: 'danger' });
    if (!yes) return;
    try {
      await runner.cancel(view.run.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The run could not be cancelled.');
    }
  };

  const toggle = (path: string, on: boolean) => setSelected((s) => (on ? [...s, path] : s.filter((p) => p !== path)));

  return (
    <>
      <PageHead
        title="Functional tests"
        lead="Runs the functional regression suite on this computer, against the local Supabase. Docker and Supabase start when needed. Only under pnpm admin:dev."
      />
      {error && <Note tone="error" live="assertive">{error}</Note>}

      <Card as="section" aria-labelledby="ft-choose" className="gap-4">
        <h2 id="ft-choose" className={H2}>Choose tests</h2>
        {specs.error && <Note tone="error">{specs.error}</Note>}
        {specs.data && (
          <>
            <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-semibold text-text">
              <input type="checkbox" data-testid="ft-all" checked={isAll(selected, all)} onChange={(e) => setSelected(e.target.checked ? all.map((s) => s.path) : [])} />
              Select all ({all.reduce((n, s) => n + s.tests, 0)} tests)
            </label>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-4">
              {groups.map((g) => {
                const inGroup = g.specs.filter((s) => chosen.has(s.path)).length;
                return (
                  <fieldset key={g.area} className="m-0 flex flex-col gap-1.5 rounded-[var(--radius-btn)] border border-line p-3">
                    <legend className="px-1">
                      <label className="flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-text">
                        <input
                          type="checkbox"
                          data-testid={`ft-area-${g.area}`}
                          checked={inGroup === g.specs.length}
                          ref={(el) => { if (el) el.indeterminate = inGroup > 0 && inGroup < g.specs.length; }}
                          onChange={(e) => setSelected((s) => toggleArea(s, g.area, all, e.target.checked))}
                        />
                        {g.label}
                      </label>
                    </legend>
                    {g.specs.map((s) => (
                      <label key={s.path} className="flex cursor-pointer items-center gap-2 text-[13px] text-text">
                        <input type="checkbox" data-testid={`ft-spec-${s.path}`} checked={chosen.has(s.path)} onChange={(e) => toggle(s.path, e.target.checked)} />
                        <span className="min-w-0 flex-1">{s.label}</span>
                        <span className="text-[11.5px] text-muted">{s.tests} {s.tests === 1 ? 'test' : 'tests'}</span>
                      </label>
                    ))}
                  </fieldset>
                );
              })}
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <Field label="Tests" id="ft-grep" className="w-[200px]">
                <Select value={grep ?? ''} onChange={(e) => setGrep((e.target.value || null) as FunctionalTag | null)}>
                  <option value="">Positive and negative</option>
                  <option value="@positive">Positive only</option>
                  <option value="@negative">Negative only</option>
                </Select>
              </Field>
              <label className="flex cursor-pointer items-center gap-2 pb-2.5 text-[13px] text-text">
                <input type="checkbox" checked={headed} onChange={(e) => setHeaded(e.target.checked)} /> Watch the browsers
              </label>
              <label className="flex cursor-pointer items-center gap-2 pb-2.5 text-[13px] text-text">
                <input type="checkbox" checked={rebuild} onChange={(e) => setRebuild(e.target.checked)} /> Rebuild the extension
              </label>
              <Button variant="primary" data-testid="ft-run" disabled={!selected.length || going || starting} onClick={() => void start()} className="ml-auto">
                <Play size={15} aria-hidden="true" /> {selected.length ? `Run ${count} ${count === 1 ? 'test' : 'tests'}` : 'Run'}
              </Button>
            </div>
            {going && <Note>A run is going. Wait for it, or cancel it.</Note>}
          </>
        )}
      </Card>

      {shown && (
        <Card as="section" aria-labelledby="ft-run-title" className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="ft-run-title" className={H2}>{view.run ? `Run of ${when(view.run.startedAt)}` : 'Run'}</h2>
            {view.run && isActive(view.run) && (
              <Button variant="danger" size="small" data-testid="ft-cancel" onClick={() => void cancel()}>
                <Square size={13} aria-hidden="true" /> Cancel
              </Button>
            )}
          </div>
          {view.error && <Note tone="error" live="polite">{view.error}</Note>}
          {view.run && <RunResults run={view.run} tests={view.tests} reportUrl={runner.reportUrl(view.run.id)} />}
        </Card>
      )}

      <Card as="section" aria-labelledby="ft-history" className="gap-3">
        <h2 id="ft-history" className={H2}>Earlier runs</h2>
        {historyError && <Note tone="error">{historyError}</Note>}
        {history && history.runs.length === 0 && <Note>No runs yet. Choose tests and press Run.</Note>}
        {!!history?.runs.length && (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0" data-testid="ft-history-list">
            {history.runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2.5 text-[13px]">
                <RunStatusBadge status={r.status} />
                <button type="button" className="text-left font-semibold text-text underline" onClick={() => setShown(r.id)} aria-current={r.id === shown || undefined}>
                  {when(r.startedAt)}
                </button>
                <span className="text-muted">{r.specs.length ? `${r.specs.length} ${r.specs.length === 1 ? 'file' : 'files'}` : 'All tests'}</span>
                <span className="text-muted">{r.counts.passed}/{r.counts.total} passed</span>
                <span className="text-muted">{duration(r.durationMs)}</span>
                {r.hasReport && <ReportLink href={runner.reportUrl(r.id)} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
