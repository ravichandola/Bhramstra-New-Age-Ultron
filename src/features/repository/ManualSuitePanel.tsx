import { Button } from '@bhramastra/ui';
import { ArrowDown, ArrowUp, CheckCircle2, Play, X } from 'lucide-react';
import { useMemo } from 'react';
import { isManualEligible, summarizeRun, verdict } from '../../manual/model';
import type { ManualRun, ManualStatus } from '../../manual/types';
import { confirmAction } from '../../shared/confirm';
import { inProgressRun, useManualStore } from '../../store/useManualStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { CasePicker } from './CasePicker';
import { SuitePicker } from './SuitePicker';
import { field } from './ui';

const STATUS_BUTTONS: { status: Exclude<ManualStatus, 'pending'>; label: string; tone: string }[] = [
  { status: 'passed', label: 'Pass', tone: 'border-success/50 bg-success/15 text-success' },
  { status: 'failed', label: 'Fail', tone: 'border-danger/50 bg-danger/15 text-danger' },
  { status: 'blocked', label: 'Blocked', tone: 'border-warning/50 bg-warning/15 text-warning' },
  { status: 'skipped', label: 'Skip', tone: 'border-line bg-card text-muted' },
];

const VERDICT_TEXT = {
  passed: { text: 'Passed', tone: 'bg-success/15 text-success' },
  failed: { text: 'Failed', tone: 'bg-danger/15 text-danger' },
  incomplete: { text: 'Incomplete', tone: 'bg-warning/15 text-warning' },
  empty: { text: 'Empty', tone: 'bg-accent/12 text-muted' },
} as const;

const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

function countsText(run: Pick<ManualRun, 'results'>): string {
  const s = summarizeRun(run);
  return [`${s.passed} passed`, `${s.failed} failed`, s.blocked ? `${s.blocked} blocked` : '', s.skipped ? `${s.skipped} skipped` : '', s.pending ? `${s.pending} not run` : '']
    .filter(Boolean)
    .join(', ');
}

/** The test cases of one run, each with Pass, Fail, Blocked or Skip and an optional note. */
function RunTracker({ run }: { run: ManualRun }) {
  const testCases = useTestCaseStore((s) => s.testCases);
  const mark = useManualStore((s) => s.mark);
  const note = useManualStore((s) => s.note);
  const finish = useManualStore((s) => s.finish);
  const discard = useManualStore((s) => s.discard);
  const byId = useMemo(() => new Map(testCases.map((t) => [t.id, t])), [testCases]);
  const done = run.results.filter((r) => r.status !== 'pending').length;

  return (
    <div className="flex flex-col gap-3" data-testid="manual-run">
      <p className="m-0 text-[12.5px] font-semibold text-text" data-testid="manual-run-progress">
        {done} of {run.results.length} done{run.tester ? ` · ${run.tester}` : ''}
      </p>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {run.results.map((r) => {
          const tc = byId.get(r.testCaseId);
          return (
            <li key={r.testCaseId} className="rounded-[var(--radius-btn)] border border-line bg-bg/40 p-3" data-testid={`manual-case-${r.testCaseId}`}>
              <p className="m-0 mb-2 text-[13px] font-medium text-text">{r.title}</p>
              {tc && (
                <details className="mb-2">
                  <summary className="cursor-pointer text-[12px] text-muted">Steps ({tc.steps.filter((s) => s.included).length})</summary>
                  <ol className="m-0 mt-1.5 flex list-decimal flex-col gap-1.5 pl-5 text-[12.5px] text-text">
                    {tc.steps.filter((s) => s.included).map((s) => (
                      <li key={s.id}>
                        {s.action}
                        {s.expected && <span className="block text-[11.5px] text-muted">Expected: {s.expected}</span>}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Result for ${r.title}`}>
                {STATUS_BUTTONS.map((b) => (
                  <button
                    key={b.status}
                    type="button"
                    aria-pressed={r.status === b.status}
                    data-testid={`manual-mark-${r.testCaseId}-${b.status}`}
                    className={`inline-flex min-h-[34px] items-center rounded-[var(--radius-btn)] border px-3 text-[12.5px] font-semibold ${r.status === b.status ? b.tone : 'border-line bg-bg text-text hover:border-accent'}`}
                    onClick={() => void mark(r.testCaseId, b.status)}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
              {r.status !== 'pending' && (
                <textarea
                  className={`${field} field-sizing-content mt-2 min-h-[40px] resize-none`}
                  aria-label={`Note for ${r.title}`}
                  data-testid={`manual-note-${r.testCaseId}`}
                  placeholder={r.status === 'failed' ? 'What went wrong?' : 'Note (optional)'}
                  defaultValue={r.note ?? ''}
                  maxLength={1000}
                  onBlur={(e) => {
                    if (e.target.value !== (r.note ?? '')) void note(r.testCaseId, e.target.value);
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
      <div className="grid gap-2">
        <Button variant="primary" block data-testid="manual-finish" onClick={() => void finish()}>
          <CheckCircle2 size={15} aria-hidden="true" /> Finish run
        </Button>
        <button
          type="button"
          className="self-start text-[12px] text-muted underline hover:text-danger"
          data-testid="manual-discard"
          onClick={() =>
            void confirmAction({ title: 'Discard this run?', description: 'The results you marked so far are removed. The suite is not touched.', confirmLabel: 'Discard run', tone: 'danger' }).then((yes) => { if (yes) return discard(); })
          }
        >
          Discard this run
        </button>
      </div>
    </div>
  );
}

function RunHistory({ runs }: { runs: ManualRun[] }) {
  if (runs.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="manual-history">
      <h3 className="m-0 text-[12px] font-semibold text-muted">Past runs</h3>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {runs.map((run) => {
          const v = VERDICT_TEXT[verdict(run)];
          return (
            <li key={run.id} className="rounded-[var(--radius-btn)] border border-line bg-bg/40 px-3 py-2" data-testid={`manual-past-${run.id}`}>
              <details>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[12.5px] text-text">
                  <span className="min-w-0 truncate">{when(run.startedAt)}{run.tester ? ` · ${run.tester}` : ''}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${v.tone}`}>{v.text}</span>
                </summary>
                <p className="m-0 mt-1.5 text-[12px] text-muted">{countsText(run)}</p>
                <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0 text-[12.5px]">
                  {run.results.map((r) => (
                    <li key={r.testCaseId} className="text-text">
                      <span className="font-semibold">{r.status === 'pending' ? 'not run' : r.status}</span>: {r.title}
                      {r.note && <span className="block text-[11.5px] text-muted">{r.note}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Manual suites: name a group of authorized test cases, club them, and track a run of them by hand. */
export function ManualSuitePanel() {
  const testCases = useTestCaseStore((s) => s.testCases);
  const suites = useManualStore((s) => s.suites);
  const suite = useManualStore((s) => s.suite);
  const runs = useManualStore((s) => s.runs);
  const tester = useManualStore((s) => s.tester);
  const error = useManualStore((s) => s.error);
  const current = useManualStore(inProgressRun);
  const { select, create, rename, removeSuite, addCases, removeCase, move, setTester, start } = useManualStore.getState();

  const byId = useMemo(() => new Map(testCases.map((t) => [t.id, t])), [testCases]);
  const members = useMemo(() => (suite ? suite.testCaseIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])) : []), [suite, byId]);
  const candidates = useMemo(
    () => testCases.filter((t) => isManualEligible(t) && !suite?.testCaseIds.includes(t.id)).map((t) => ({ id: t.id, title: t.title, steps: t.steps.filter((s) => s.included).length })),
    [testCases, suite]
  );
  const finished = runs.filter((r) => r.suiteId === suite?.id && r.finishedAt !== undefined);
  const locked = !!current;

  return (
    <section aria-label="Manual suite" data-testid="manual-section" className="flex flex-col gap-3">
      <SuitePicker
        kind="manual"
        suites={suites.map((s) => ({ id: s.id, name: s.name, count: s.testCaseIds.length }))}
        activeId={suite?.id ?? null}
        disabled={locked}
        error={error}
        canDelete
        onSelect={select}
        onCreate={create}
        onRename={rename}
        onDelete={removeSuite}
      />

      {!suite ? (
        <p data-testid="manual-empty" className="m-0 rounded-[var(--radius-btn)] border border-dashed border-line px-3 py-5 text-center text-[12.5px] text-muted">
          Make a suite to group authorized test cases and run them by hand.
        </p>
      ) : (
        <>
          <CasePicker kind="manual" candidates={candidates} disabled={locked} onAdd={addCases} />

          {members.length === 0 ? (
            <p data-testid="manual-no-cases" className="m-0 rounded-[var(--radius-btn)] border border-dashed border-line px-3 py-4 text-center text-[12.5px] text-muted">
              This suite has no test cases yet. Add authorized test cases above.
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0" data-testid="manual-cases">
              {members.map((tc, index) => (
                <li key={tc.id} className="flex items-center gap-2.5 border-b border-line py-2.5 last:border-b-0" data-testid={`manual-member-${tc.id}`}>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-text" title={tc.title}>{tc.title}</span>
                  <span className="shrink-0 text-[11.5px] text-muted">{tc.steps.filter((s) => s.included).length} steps</span>
                  <span className="flex shrink-0 flex-col">
                    <button type="button" className="text-muted hover:text-text disabled:opacity-30" disabled={locked || index === 0} aria-label="Move up" onClick={() => void move(tc.id, -1)}><ArrowUp size={12} aria-hidden="true" /></button>
                    <button type="button" className="text-muted hover:text-text disabled:opacity-30" disabled={locked || index === members.length - 1} aria-label="Move down" onClick={() => void move(tc.id, 1)}><ArrowDown size={12} aria-hidden="true" /></button>
                  </span>
                  <button type="button" className="shrink-0 text-muted hover:text-danger disabled:opacity-30" disabled={locked} aria-label={`Remove ${tc.title} from the suite`} data-testid={`manual-remove-${tc.id}`} onClick={() => void removeCase(tc.id)}>
                    <X size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {current ? (
            <RunTracker run={current} />
          ) : (
            <div className="flex flex-col gap-2">
              <input
                className={field}
                aria-label="Tester name"
                data-testid="manual-tester"
                placeholder="Tester name (optional)"
                value={tester}
                onChange={(e) => setTester(e.target.value)}
              />
              <Button variant="primary" block data-testid="manual-start" disabled={members.length === 0} onClick={() => void start(testCases)}>
                <Play size={15} aria-hidden="true" /> Start manual run ({members.length})
              </Button>
            </div>
          )}

          <RunHistory runs={finished} />
        </>
      )}
    </section>
  );
}
