import { Button, Card, Field, Note, Select } from '@bhramastra/ui';
import { History, ListChecks, Play, Square, Activity } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FunctionalRunnerError, type FunctionalRunner } from '../../application/ports';
import { useServices } from '../../application/services';
import {
  groupSpecs, isActive, isAll, specsToRequest, testsIn, toggleArea, type FunctionalRun, type FunctionalTag,
} from '../../domain/functionalTests';
import { when } from '../../domain/time';
import { useFeedback } from '../../shared/feedback';
import { PageHead } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';
import { RunHistory } from './RunHistory';
import { RunResults } from './RunResults';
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

type TabId = 'choose' | 'run' | 'history';

/** One tab's content: a titled card, only mounted while its tab is selected. */
function TabPanel({ id, open, title, lead, children }: { id: TabId; open: TabId; title: string; lead: string; children: ReactNode }) {
  if (open !== id) return null;
  return (
    <Card as="section" role="tabpanel" id={`ft-panel-${id}`} aria-labelledby={`ft-tab-${id}`} className="gap-4">
      <header className="flex flex-col gap-0.5 border-b border-line pb-3">
        <h2 className="m-0 text-[16px] font-bold text-text">{title}</h2>
        <p className="m-0 text-[12.5px] text-muted">{lead}</p>
      </header>
      {children}
    </Card>
  );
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
  const [open, setOpen] = useState<TabId>('choose');
  const opened = useRef(false);

  const loadHistory = useCallback(async () => {
    try {
      const next = await runner.runs(30);
      setHistory(next);
      setHistoryError(null);
      setShown((current) => current ?? next.active ?? next.runs[0]?.id ?? null);
      if (next.active && !opened.current) setOpen('run');
      opened.current = true;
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
      setOpen('run');
      await loadHistory();
    } catch (e) {
      if (e instanceof FunctionalRunnerError && e.kind === 'busy' && e.active) { setShown(e.active); setOpen('run'); }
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
      {view.error && <Note tone="error" live="polite">{view.error}</Note>}
      {historyError && <Note tone="error">{historyError}</Note>}

      <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Functional tests" className="flex gap-1 overflow-x-auto border-b border-line">
        {([
          ['choose', 'Select tests', ListChecks, specs.data ? `${all.reduce((n, x) => n + x.tests, 0)}` : undefined],
          ['run', 'Results', Activity, view.run ? `${view.run.counts.passed}/${view.run.counts.total}` : undefined],
          ['history', 'History', History, history ? `${history.runs.length}` : undefined],
        ] as const).map(([id, label, Icon, badge]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`ft-tab-${id}`}
            aria-selected={open === id}
            aria-controls={`ft-panel-${id}`}
            disabled={id === 'run' && !shown}
            onClick={() => setOpen(id)}
            className={`-mb-px flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2.5 text-[13.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${open === id ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text'}`}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
            {badge && <span className="rounded-full bg-line px-2 py-0.5 font-mono text-[11px] font-medium text-muted">{badge}</span>}
          </button>
        ))}
      </div>
      <TabPanel id="choose" open={open} title="Select tests" lead="Pick the areas or files to run, then press Run.">
        <div className="flex flex-col gap-4">
        {specs.error && <Note tone="error">{specs.error}</Note>}
        {specs.data && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex cursor-pointer items-center gap-2.5 rounded-full border border-line bg-bg px-3.5 py-1.5 text-[13px] font-semibold text-text transition-colors hover:bg-accent/10">
                <input type="checkbox" data-testid="ft-all" checked={isAll(selected, all)} onChange={(e) => setSelected(e.target.checked ? all.map((s) => s.path) : [])} />
                Select all ({all.reduce((n, s) => n + s.tests, 0)} tests)
              </label>
              <span className="text-[12.5px] text-muted" aria-live="polite">
                {selected.length ? `${selected.length} of ${all.length} files selected · ${count} ${count === 1 ? 'test' : 'tests'}` : 'Nothing selected yet'}
              </span>
              {!!selected.length && (
                <button type="button" className="cursor-pointer text-[12.5px] font-semibold text-accent-text hover:underline" onClick={() => setSelected([])}>Clear</button>
              )}
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] items-start gap-4">
              {groups.map((g) => {
                const inGroup = g.specs.filter((s) => chosen.has(s.path)).length;
                return (
                  <fieldset key={g.area} className="m-0 flex min-w-0 flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-bg p-3.5">
                    <legend className="sr-only">{g.label}</legend>
                    <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
                      <label className="flex cursor-pointer items-center gap-2 text-[13.5px] font-semibold text-text">
                        <input
                          type="checkbox"
                          data-testid={`ft-area-${g.area}`}
                          checked={inGroup === g.specs.length}
                          ref={(el) => { if (el) el.indeterminate = inGroup > 0 && inGroup < g.specs.length; }}
                          onChange={(e) => setSelected((s) => toggleArea(s, g.area, all, e.target.checked))}
                        />
                        {g.label}
                      </label>
                      <span className="rounded-full bg-line px-2 py-0.5 font-mono text-[11px] text-muted">{inGroup}/{g.specs.length}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {g.specs.map((s) => (
                        <label key={s.path} className={`flex cursor-pointer items-center gap-2 rounded-full border py-1.5 pl-2.5 pr-1.5 text-[12.5px] text-text transition-colors hover:border-accent/60 ${chosen.has(s.path) ? 'border-accent/60 bg-accent/10 font-semibold' : 'border-line bg-card'}`}>
                          <input type="checkbox" data-testid={`ft-spec-${s.path}`} checked={chosen.has(s.path)} onChange={(e) => toggle(s.path, e.target.checked)} />
                          <span>{s.label}</span>
                          <span className="rounded-full bg-line px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted">{s.tests} {s.tests === 1 ? 'test' : 'tests'}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                );
              })}
            </div>
            <div className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-[var(--radius-card)] border border-line bg-bg p-3.5">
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
        </div>
      </TabPanel>

      {shown && (
        <TabPanel id="run" open={open} title={view.run ? `Run of ${when(view.run.startedAt)}` : 'Run results'} lead="Live progress, failures and the full report for one run.">
          <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {view.run && isActive(view.run) && (
              <Button variant="danger" size="small" data-testid="ft-cancel" onClick={() => void cancel()}>
                <Square size={13} aria-hidden="true" /> Cancel
              </Button>
            )}
          </div>
          {view.run && <RunResults run={view.run} tests={view.tests} reportUrl={runner.reportUrl(view.run.id)} />}
          </div>
        </TabPanel>
      )}

      <TabPanel id="history" open={open} title="Run history" lead="Every run on this computer. Pick one to see its results.">
        {history && <RunHistory runs={history.runs} shown={shown} onOpen={(id) => { setShown(id); setOpen('run'); }} reportUrl={(id) => runner.reportUrl(id)} />}
      </TabPanel>
      </div>
    </>
  );
}
