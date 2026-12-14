import { Badge, Button } from '@bhramastra/ui';
import { CheckCircle2, Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { isManualEligible, summarizeRun, verdict } from '../../manual/model';
import type { ManualRun, ManualStatus } from '../../manual/types';
import { confirmAction } from '../../shared/confirm';
import { inProgressRun, useManualStore } from '../../store/useManualStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { activeSteps, branchLabel } from '../../testcase/branches';
import { resolveApprovedTestCase } from '../../testcase/published';
import { CaseListHeader, RowActions } from './caseList';
import { CasePicker } from './CasePicker';
import { SuitePicker } from './SuitePicker';
import { actionBar, field, listCard, progressBar } from './ui';

const STATUS_BUTTONS: { status: Exclude<ManualStatus, 'pending'>; label: string; tone: string }[] = [
  { status: 'passed', label: 'Pass', tone: 'border-success/50 bg-success/15 text-success' },
  { status: 'failed', label: 'Fail', tone: 'border-danger/50 bg-danger/15 text-danger' },
  { status: 'blocked', label: 'Blocked', tone: 'border-warning/50 bg-warning/15 text-warning' },
  { status: 'skipped', label: 'Skip', tone: 'border-line bg-card text-muted' },
];

const VERDICT_TEXT = {
  passed: { text: 'Passed', tone: 'success' },
  failed: { text: 'Failed', tone: 'danger' },
  incomplete: { text: 'Incomplete', tone: 'warning' },
  empty: { text: 'Empty', tone: 'neutral' },
} as const;

const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

function countsText(run: Pick<ManualRun, 'results'>): string {
  const s = summarizeRun(run);
  return [`${s.passed} passed`, `${s.failed} failed`, s.blocked ? `${s.blocked} blocked` : '', s.skipped ? `${s.skipped} skipped` : '', s.pending ? `${s.pending} not run` : '']
    .filter(Boolean)
    .join(', ');
}

/** One test case of a run: its steps, the four results and, once marked, a note. */
function RunCase({ result: r }: { result: ManualRun['results'][number] }) {
  const stored = useTestCaseStore((s) => s.testCases.find((t) => t.id === r.testCaseId));
  // A newer draft may be in progress; the tester follows the approved revision.
  const testCase = useMemo(() => (stored ? resolveApprovedTestCase(stored) : null), [stored]);
  const mark = useManualStore((s) => s.mark);
  const note = useManualStore((s) => s.note);
  const [text, setText] = useState(r.note ?? '');
  const steps = activeSteps(testCase?.steps ?? []);
  const needsReason = (r.status === 'failed' || r.status === 'blocked') && !text.trim();

  return (
    <li className={`${listCard} min-w-0 p-3`} data-testid={`manual-case-${r.testCaseId}`}>
      <p className="m-0 text-[13px] font-medium text-text [overflow-wrap:anywhere]">{r.title}</p>
      {testCase && (
        <details>
          <summary className="flex min-h-[36px] cursor-pointer items-center text-[12px] text-muted">Steps ({steps.length})</summary>
          <ol className="m-0 mb-2 flex list-decimal flex-col gap-1.5 pl-5 text-[12.5px] text-text [overflow-wrap:anywhere]">
            {steps.map((s) => (
              <li key={s.id}>
                {testCase && s.branch && <span className="block text-[11.5px] font-semibold text-accent-text">{branchLabel(testCase.steps, s)}</span>}
                {s.action}
                {s.expected && <span className="block text-[11.5px] text-muted">Expected: {s.expected}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={`Result for ${r.title}`}>
        {STATUS_BUTTONS.map((b) => (
          <button
            key={b.status}
            type="button"
            aria-pressed={r.status === b.status}
            data-testid={`manual-mark-${r.testCaseId}-${b.status}`}
            className={`min-h-[44px] min-w-0 rounded-[var(--radius-btn)] border px-1 text-[12.5px] font-semibold ${r.status === b.status ? b.tone : 'border-line bg-bg text-text hover:border-accent'}`}
            onClick={() => void mark(r.testCaseId, b.status)}
          >
            {b.label}
          </button>
        ))}
      </div>
      {r.status !== 'pending' && (
        <>
          <textarea
            className={`${field} field-sizing-content mt-2 min-h-[44px] resize-none`}
            aria-label={`Note for ${r.title}`}
            aria-describedby={needsReason ? `manual-reason-${r.testCaseId}` : undefined}
            data-testid={`manual-note-${r.testCaseId}`}
            placeholder={r.status === 'failed' ? 'What went wrong?' : r.status === 'blocked' ? 'What is blocking it?' : 'Note (optional)'}
            value={text}
            maxLength={1000}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              if (text !== (r.note ?? '')) void note(r.testCaseId, text);
            }}
          />
          {needsReason && (
            <p id={`manual-reason-${r.testCaseId}`} data-testid={`manual-reason-${r.testCaseId}`} className="m-0 mt-1 text-[11.5px] text-warning">
              Add a note so someone else can reproduce this.
            </p>
          )}
        </>
      )}
    </li>
  );
}

/** A run in progress: how far it is, each test case, and Finish kept in reach. */
function RunTracker({ run }: { run: ManualRun }) {
  const finish = useManualStore((s) => s.finish);
  const discard = useManualStore((s) => s.discard);
  const total = run.results.length;
  const done = run.results.filter((r) => r.status !== 'pending').length;
  const finishRun = async () => {
    const left = total - done;
    if (left > 0 && !(await confirmAction({ title: 'Finish with test cases not run?', description: `${left} of ${total} ${left === 1 ? 'has' : 'have'} no result. The run is saved as incomplete unless something failed.`, confirmLabel: 'Finish anyway' }))) return;
    await finish();
  };

  return (
    <div className="flex flex-col gap-2.5" data-testid="manual-run">
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {run.results.map((r) => <RunCase key={`${run.id}-${r.testCaseId}`} result={r} />)}
      </ul>
      <button
        type="button"
        className="min-h-[44px] self-center px-3 text-[12px] text-muted underline hover:text-danger"
        data-testid="manual-discard"
        onClick={() =>
          void confirmAction({ title: 'Discard this run?', description: 'The results you marked so far are removed. The suite is not touched.', confirmLabel: 'Discard run', tone: 'danger' }).then((yes) => { if (yes) return discard(); })
        }
      >
        Discard this run
      </button>
      <div className={actionBar}>
        <div className="flex items-center gap-2">
          <p className="m-0 shrink-0 text-[12px] font-semibold text-text" role="status" data-testid="manual-run-progress">
            {done} of {total} done{run.tester ? ` · ${run.tester}` : ''}
          </p>
          <progress className={progressBar} max={total} value={done} aria-label="Run progress" />
        </div>
        <Button variant="primary" block data-testid="manual-finish" onClick={() => void finishRun()}>
          <CheckCircle2 size={15} aria-hidden="true" /> Finish run
        </Button>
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
                  <Badge tone={v.tone} size="small" className="shrink-0">{v.text}</Badge>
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
  const stored = useTestCaseStore((s) => s.testCases);
  const testCases = useMemo(() => stored.map((t) => resolveApprovedTestCase(t) ?? t), [stored]);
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
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [suite?.id]);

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
          {current ? (
            <RunTracker run={current} />
          ) : (
            <>
              <CasePicker kind="manual" scopeKey={suite.id} candidates={candidates} disabled={locked} onAdd={addCases} />

              {members.length === 0 ? (
                <p data-testid="manual-no-cases" className="m-0 rounded-[var(--radius-btn)] border border-dashed border-line px-3 py-4 text-center text-[12.5px] text-muted">
                  This suite has no test cases yet. Add authorized test cases above.
                </p>
              ) : (
                <div className={listCard}>
                  <CaseListHeader count={members.length} editing={editing} onToggle={() => setEditing((v) => !v)} testId="manual-edit-list" />
                  <ol className="m-0 flex list-none flex-col p-0" data-testid="manual-cases">
                    {members.map((tc, index) => (
                      <li key={tc.id} className="flex min-h-[52px] items-center gap-2.5 border-b border-line py-1.5 pl-3 pr-1 last:border-b-0" data-testid={`manual-member-${tc.id}`}>
                        <span className="w-4 shrink-0 text-right text-[11.5px] tabular-nums text-muted" aria-hidden="true">{index + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 text-[13px] font-medium text-text [overflow-wrap:anywhere]" title={tc.title}>{tc.title}</span>
                          <span className="block text-[11.5px] text-muted">{tc.steps.filter((s) => s.included).length} steps</span>
                        </span>
                        {editing && (
                          <RowActions title={tc.title} first={index === 0} last={index === members.length - 1} onMove={(delta) => void move(tc.id, delta)} onRemove={() => void removeCase(tc.id)} removeTestId={`manual-remove-${tc.id}`} />
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}

          <RunHistory runs={finished} />

          {!current && (
            <div className={actionBar}>
              <input
                className={`${field} min-h-[44px]`}
                aria-label="Tester name"
                data-testid="manual-tester"
                placeholder="Tester name (optional)"
                maxLength={60}
                value={tester}
                onChange={(e) => setTester(e.target.value)}
              />
              <Button variant="primary" block data-testid="manual-start" disabled={members.length === 0} onClick={() => void start(testCases)}>
                <Play size={15} aria-hidden="true" /> Start manual run ({members.length})
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
