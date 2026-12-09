import { AlertTriangle, Check, CheckCircle2, ChevronDown, ClipboardList, Plus, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CHECKPOINT_KINDS, CHECKPOINT_KIND_LABELS, kindNeedsValue } from '../../shared/checkpointKinds';
import { confirmAction, confirmAndDelete, notify } from '../../shared/confirm';
import { db } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { buildTestCaseMarkdown, buildTestCasePlaywright } from '../../testcase/export';
import { stepsNeedingAttention } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase, TestCaseStatus, TestCaseStep } from '../../testcase/types';
import type { ActionItem, CheckpointItem, CheckpointKind, RecordingSession } from '../../types/session';
import { ReportDownload } from '../export/ReportDownload';
import { lowCoverage, testCaseCoverage } from '../../regression/coverage';

const field =
  'w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent disabled:opacity-70';
/** Text areas grow with their text, so nothing is cut off and short text leaves no empty rows. */
const area = `${field} field-sizing-content min-h-[40px] resize-none`;
const label = 'flex flex-col gap-1 text-[12px] font-medium text-muted';
const primaryBtn =
  'btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] px-4 text-[13px] font-semibold disabled:opacity-50';
const ghostBtn =
  'btn-ghost inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-4 text-[13px] font-semibold text-text hover:border-accent';

const STATUS: Record<TestCaseStatus, { text: string; tone: string }> = {
  draft: { text: 'Draft', tone: 'bg-accent/12 text-accent-text' },
  submitted: { text: 'In review', tone: 'bg-warning/15 text-warning' },
  approved: { text: 'Authorized', tone: 'bg-success/15 text-success' },
  rejected: { text: 'Rejected', tone: 'bg-danger/15 text-danger' },
};

/** One word per step: what the reviewer still has to do, or that it is done. */
function stepState(step: TestCaseStep): { text: string; tone: string } {
  if (step.validation === 'failed') return { text: 'Failed', tone: 'bg-danger/15 text-danger' };
  if (step.edited || step.validation === 'passed') return { text: 'Checked', tone: 'bg-success/15 text-success' };
  return { text: 'To verify', tone: 'bg-accent/12 text-accent-text' };
}

function StepRow({ tcId, step, locked, open, onToggle }: { tcId: string; step: TestCaseStep; locked: boolean; open: boolean; onToggle: () => void }) {
  const updateStep = useTestCaseStore((s) => s.updateStep);
  const [more, setMore] = useState(false);
  const state = stepState(step);
  const disabled = locked || !step.included;
  return (
    <li data-testid={`tc-step-${step.step}`} className={`border-b border-line last:border-b-0 ${step.included ? '' : 'opacity-50'}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        data-testid={`tc-toggle-${step.step}`}
        className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-bg/60"
      >
        <span className="mt-0.5 w-4 shrink-0 text-right font-mono text-[12px] text-muted">{step.step}</span>
        <span className="min-w-0 flex-1">
          <span className={`block text-[13px] font-medium leading-snug text-text [overflow-wrap:anywhere] ${open ? 'line-clamp-1' : 'line-clamp-2'} ${step.included ? '' : 'line-through'}`}>
            {step.action || 'Untitled step'}
          </span>
          {!open && (
            <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-snug text-muted [overflow-wrap:anywhere]">
              {step.expected || 'Expected result not written'}
            </span>
          )}
        </span>
        <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${state.tone}`}>{state.text}</span>
      </button>

      {open && (
        <div className="animate-pop flex flex-col gap-3 bg-bg/40 px-4 pb-4 pt-2">
          <label className={label}>
            Action
            <textarea rows={1} className={area} value={step.action} disabled={disabled} data-testid={`tc-action-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { action: e.target.value })} />
          </label>
          <label className={label}>
            Expected result
            <textarea className={`${area} min-h-[60px]`} value={step.expected} disabled={disabled} data-testid={`tc-expected-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { expected: e.target.value })} />
          </label>

          {!locked && (
            <div className="flex items-center gap-4 text-[12.5px]">
              {state.text !== 'Checked' && step.included && (
                <button type="button" className="inline-flex items-center gap-1 font-semibold text-success hover:underline" data-testid={`tc-confirm-${step.step}`} onClick={() => void updateStep(tcId, step.id, { expected: step.expected })}>
                  <Check size={14} aria-hidden="true" /> Looks correct
                </button>
              )}
              <label className="cursor-pointer text-muted hover:text-text">
                <input type="checkbox" className="sr-only" checked={step.included} data-testid={`tc-include-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { included: e.target.checked })} />
                {step.included ? 'Remove step' : 'Keep step'}
              </label>
              <button type="button" className="ml-auto text-muted hover:text-text" onClick={() => setMore(!more)} aria-expanded={more}>
                {more ? 'Less' : 'More'}
              </button>
            </div>
          )}

          {(more || locked) && (
            <div className="flex flex-col gap-3 rounded-[var(--radius-btn)] border border-line bg-card p-3">
              <div className="flex flex-col gap-3">
                <label className={label}>
                  Automated check
                  <select className={field} value={step.assertion ?? ''} disabled={disabled} data-testid={`tc-check-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { assertion: (e.target.value || null) as CheckpointKind | null })}>
                    <option value="">None (manual)</option>
                    {CHECKPOINT_KINDS.map((k) => (
                      <option key={k} value={k}>{CHECKPOINT_KIND_LABELS[k]}</option>
                    ))}
                  </select>
                </label>
                {step.assertion && kindNeedsValue(step.assertion) && (
                  <label className={label}>
                    Data
                    <textarea rows={1} className={area} value={step.assertValue} disabled={disabled} data-testid={`tc-value-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { assertValue: e.target.value })} />
                  </label>
                )}
              </div>
              {step.assertion && step.assertion !== 'url_matches' && (
                <label className={label}>
                  Element{step.frameSelector ? ' (in iframe)' : ''}
                  <textarea rows={1} className={`${area} font-mono text-[12px]`} value={step.target} disabled={disabled} data-testid={`tc-target-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { target: e.target.value })} />
                  {step.fragile && (
                    <span data-testid={`tc-fragile-${step.step}`} className="flex items-start gap-1.5 text-[11.5px] text-accent-text">
                      <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
                      May break if the layout changes. Use a data-testid if you can.
                    </span>
                  )}
                </label>
              )}
              <label className="flex cursor-pointer items-start gap-2 text-[12.5px] text-text">
                <input type="checkbox" className="mt-0.5" checked={step.optional === true} disabled={disabled} data-testid={`tc-optional-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { optional: e.target.checked })} />
                <span>
                  Only when it appears
                  <span className="block text-[11.5px] text-muted">For a popup or prompt that shows on some runs only (KYC, survey, offer). The test skips it when it does not show, instead of failing.</span>
                </span>
              </label>
              <p className="m-0 line-clamp-4 text-[12px] text-muted [overflow-wrap:anywhere]" title={step.observed}>
                <span className="font-semibold text-text/80">Seen when recorded: </span>{step.observed}
              </p>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function Decision({ testCase }: { testCase: TestCase }) {
  const source = useSource(testCase.sessionId);
  const submit = useTestCaseStore((s) => s.submit);
  const decide = useTestCaseStore((s) => s.decide);
  const reopen = useTestCaseStore((s) => s.reopen);
  const setChecked = useTestCaseStore((s) => s.setChecked);
  const [author, setAuthor] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [comment, setComment] = useState('');

  const confirmBox = (testId: string, checked: boolean, onChange: (v: boolean) => void, text: string) => (
    <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-snug text-text">
      <input type="checkbox" checked={checked} data-testid={testId} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" onChange={(e) => onChange(e.target.checked)} />
      {text}
    </label>
  );

  if (testCase.status === 'draft') {
    return (
      <div className="flex flex-col gap-3" aria-label="Submit for authorization">
        {confirmBox('tc-author-checked', !!testCase.authorChecked, (v) => void setChecked(testCase.id, 'author', v), 'I compared the expected results with the spec.')}
        <input className={field} placeholder="Your name" aria-label="Your name" value={author} data-testid="tc-author" onChange={(e) => setAuthor(e.target.value)} />
        <button type="button" className={primaryBtn} data-testid="tc-submit" onClick={() => void submit(testCase.id, author)}>
          <ShieldCheck size={15} aria-hidden="true" /> Submit for authorization
        </button>
      </div>
    );
  }

  if (testCase.status === 'submitted') {
    return (
      <div className="flex flex-col gap-3" aria-label="Authorization">
        <p className="m-0 text-[12.5px] text-muted">Submitted by <span className="font-semibold text-text">{testCase.submittedBy}</span>. A different person must decide.</p>
        {lowCoverage(testCaseCoverage(testCase)) && (
          <p data-testid="tc-low-coverage" className="m-0 flex items-start gap-2 text-[12px] leading-snug text-accent-text">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            Only {testCaseCoverage(testCase).asserted} of {testCaseCoverage(testCase).steps} steps have an automated check. In a regression run this test would mostly prove the steps can be clicked, not that the results are right.
          </p>
        )}
        {confirmBox('tc-reviewer-checked', !!testCase.reviewerChecked, (v) => void setChecked(testCase.id, 'reviewer', v), 'I compared the expected results with the spec.')}
        <input className={field} placeholder="Authorized tester name" aria-label="Authorized tester name" value={reviewer} data-testid="tc-reviewer" onChange={(e) => setReviewer(e.target.value)} />
        <textarea className={`${area} min-h-[52px]`} placeholder="Comment (needed to reject)" aria-label="Comment" value={comment} data-testid="tc-comment" onChange={(e) => setComment(e.target.value)} />
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" className={ghostBtn} data-testid="tc-reject" onClick={() => void decide(testCase.id, reviewer, 'rejected', comment)}>
            <XCircle size={15} aria-hidden="true" /> Reject
          </button>
          <button type="button" className={primaryBtn} data-testid="tc-approve" onClick={() => void decide(testCase.id, reviewer, 'approved', comment, source ? snapshotRecording(source.session, source.actions, source.checkpoints) : null)}>
            <CheckCircle2 size={15} aria-hidden="true" /> Authorize
          </button>
        </div>
        <button type="button" className="self-start text-[12px] text-muted underline hover:text-text" onClick={() => void reopen(testCase.id)}>Withdraw and edit</button>
      </div>
    );
  }

  const approved = testCase.status === 'approved';
  return (
    <div data-testid="tc-decision" className="flex flex-col gap-2">
      <p className="m-0 flex items-center gap-2 text-[13px] font-semibold text-text">
        {approved ? <CheckCircle2 size={16} className="text-success" aria-hidden="true" /> : <XCircle size={16} className="text-danger" aria-hidden="true" />}
        {approved ? 'Authorized' : 'Rejected'} by {testCase.reviewer}
      </p>
      {testCase.decidedAt && <p className="m-0 text-[12px] text-muted">{new Date(testCase.decidedAt).toLocaleDateString()}</p>}
      {testCase.reviewComment && <p className="m-0 text-[12.5px] text-text">“{testCase.reviewComment}”</p>}
      {!approved && <button type="button" className={ghostBtn} data-testid="tc-reopen" onClick={() => void reopen(testCase.id)}>Reopen to fix</button>}
    </div>
  );
}

interface Source { session: RecordingSession; actions: ActionItem[]; checkpoints: CheckpointItem[] }

/** The recording behind a test case: live if it is the current one, else its saved run snapshot. */
function useSource(sessionId: string): Source | null {
  const session = useSessionStore((s) => s.session);
  const actions = useSessionStore((s) => s.actions);
  const checkpoints = useSessionStore((s) => s.checkpoints);
  const [saved, setSaved] = useState<Source | null>(null);
  const isCurrent = session?.id === sessionId;
  useEffect(() => {
    if (isCurrent) return;
    let active = true;
    void db.sessionRuns.get(sessionId).then((run) => {
      if (active && run) setSaved({ session: run.session, actions: run.actions, checkpoints: run.checkpoints });
    });
    return () => { active = false; };
  }, [isCurrent, sessionId]);
  return isCurrent && session ? { session, actions, checkpoints } : saved;
}

function AuthorizedExport({ testCase }: { testCase: TestCase }) {
  const source = useSource(testCase.sessionId);
  if (!source) return <p className="m-0 text-[12px] text-muted">The recording for this test case is no longer stored, so it cannot be exported as code.</p>;
  return (
    <div data-testid="tc-export" className="mt-1 border-t border-line pt-3">
      <ReportDownload
        filenameBase={`test-case-${testCase.id.slice(0, 8)}`}
        formats={[
          { extension: 'spec.ts', label: 'Playwright (.spec.ts)', mimeType: 'text/typescript;charset=utf-8', serialize: () => buildTestCasePlaywright(testCase, source.session, source.actions, source.checkpoints, { dataDriven: {} }) },
          { extension: 'md', label: 'Test case (.md)', mimeType: 'text/markdown;charset=utf-8', serialize: () => buildTestCaseMarkdown(testCase) },
        ]}
      />
    </div>
  );
}

function TestCaseCard({ testCase, defaultOpen }: { testCase: TestCase; defaultOpen: boolean }) {
  const error = useTestCaseStore((s) => (s.error?.id === testCase.id ? s.error.message : null));
  const addStep = useTestCaseStore((s) => s.addStep);
  const updateMeta = useTestCaseStore((s) => s.updateMeta);
  const regenerate = useTestCaseStore((s) => s.regenerate);
  const remove = useTestCaseStore((s) => s.remove);
  const session = useSessionStore((s) => s.session);
  const actions = useSessionStore((s) => s.actions);
  const checkpoints = useSessionStore((s) => s.checkpoints);
  const [open, setOpen] = useState(defaultOpen);
  const [openStep, setOpenStep] = useState<string | null>(null);

  const locked = testCase.status !== 'draft';
  const kept = testCase.steps.filter((s) => s.included).length;
  const toVerify = stepsNeedingAttention(testCase).length;
  const st = STATUS[testCase.status];
  const isCurrent = session?.id === testCase.sessionId;

  const onRegenerate = async () => {
    if (!session) return;
    const ok = await confirmAction({
      title: 'Rebuild this test case?',
      description: 'Your edits are replaced by a fresh version generated from the recording.',
      confirmLabel: 'Rebuild',
      tone: 'warning',
    });
    if (!ok) return;
    await regenerate(testCase.id, session, actions, checkpoints);
    notify('Test case rebuilt from the recording');
  };

  return (
    <article className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-card" aria-label={testCase.title} data-testid="tc-card">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        data-testid="tc-card-toggle"
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
      >
        <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-muted transition-transform ${open ? '' : '-rotate-90'}`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-bold text-text">{testCase.title || 'Untitled test case'}</span>
          <span className="block text-[12px] text-muted">
            {kept} {kept === 1 ? 'step' : 'steps'}{!locked && toVerify > 0 ? ` · ${toVerify} to verify` : ''}
          </span>
        </span>
        <span data-testid="tc-status" className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${st.tone}`}>{st.text}</span>
      </button>

      {open && (
        <div className="border-t border-line">
          {error && (
            <div role="alert" data-testid="tc-error" className="m-4 rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{error}</div>
          )}

          <div className="flex flex-col gap-3 px-4 py-4">
            <label className={label}>
              Summary
              <textarea rows={1} className={area} value={testCase.title} disabled={locked} data-testid="tc-title" placeholder="What is being tested?" onChange={(e) => void updateMeta(testCase.id, { title: e.target.value })} />
            </label>
            <label className={label}>
              Preconditions
              <textarea rows={1} className={area} value={testCase.preconditions} disabled={locked} onChange={(e) => void updateMeta(testCase.id, { preconditions: e.target.value })} />
            </label>
          </div>

          <div className="flex items-center justify-between border-t border-line bg-bg/40 px-4 py-2">
            <h3 className="m-0 text-[12px] font-semibold text-muted">Steps</h3>
            {!locked && (
              <button type="button" className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent-text hover:underline" data-testid="tc-add-step" onClick={() => void addStep(testCase.id)}>
                <Plus size={13} aria-hidden="true" /> Add
              </button>
            )}
          </div>
          <ol className="m-0 list-none p-0" data-testid="tc-steps">
            {testCase.steps.map((step) => (
              <StepRow key={step.id} tcId={testCase.id} step={step} locked={locked} open={openStep === step.id} onToggle={() => setOpenStep(openStep === step.id ? null : step.id)} />
            ))}
          </ol>

          <div className="flex flex-col gap-3 border-t border-line px-4 py-4">
            {!locked && (
              <p data-testid="tc-snapshot-warning" className="m-0 flex items-start gap-2 text-[12px] leading-snug text-muted">
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
                Expected results copy what the app did while recording. A bug seen then is written as "expected". Check each against the requirement.
              </p>
            )}
            <Decision testCase={testCase} />
            {testCase.status === 'approved' && <AuthorizedExport testCase={testCase} />}
            <div className="flex items-center gap-4 text-[12px] text-muted">
              {!locked && isCurrent && (
                <button type="button" onClick={() => void onRegenerate()} data-testid="tc-regenerate" className="underline hover:text-text">Rebuild from recording</button>
              )}
              <button
                type="button"
                data-testid="tc-delete"
                className="ml-auto inline-flex items-center gap-1 hover:text-danger"
                onClick={() => void confirmAndDelete({
                  title: 'Delete this test case?',
                  description: 'The test case and its sign-off are removed. The recording itself is not touched.',
                  details: [testCase.title],
                  confirmLabel: 'Delete test case',
                }, () => remove(testCase.id), 'Test case deleted')}
              >
                <Trash2 size={12} aria-hidden="true" /> Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

/**
 * Review is a "Test cases" section. Each test case is one card that opens and closes: a one-line
 * header (title, steps, status) and, when open, the summary, steps and sign-off. Advanced fields
 * sit behind "More".
 */
export function ReviewTab() {
  const testCases = useTestCaseStore((s) => s.testCases);
  const setActiveTab = useSessionStore((s) => s.setActiveTab);
  // Review is where a test case waits to be authorized. Once authorized it moves to the Test repository.
  const pending = testCases.filter((t) => t.status !== 'approved');
  const authorized = testCases.length - pending.length;

  if (testCases.length === 0) {
    return (
      <section data-testid="tc-empty" className="surface flex flex-col items-center gap-2 p-6 text-center">
        <span className="flex size-11 items-center justify-center rounded-full bg-accent/12 text-accent-text"><ClipboardList size={22} aria-hidden="true" /></span>
        <h2 className="m-0 text-[15px] font-bold text-text">No test cases yet</h2>
        <p className="m-0 max-w-[30ch] text-[12.5px] text-muted">Record a journey and press Stop. Its test case appears here for you to review.</p>
        <button type="button" className={`${ghostBtn} mt-1 !w-auto`} onClick={() => setActiveTab('overview')}>Go to Record</button>
      </section>
    );
  }

  return (
    <section aria-label="Test cases" data-testid="tc-section" className="flex flex-col gap-3">
      <header className="flex items-center justify-between px-1">
        <h1 className="m-0 flex items-center gap-2 text-[15px] font-bold text-text">
          <ClipboardList size={17} className="text-accent-text" aria-hidden="true" /> Test cases
        </h1>
        <span className="rounded-full border border-line bg-card px-2.5 py-0.5 font-mono text-[12px] text-muted">{pending.length}</span>
      </header>
      {pending.length === 0 && (
        <section data-testid="tc-all-authorized" className="surface flex flex-col items-center gap-2 p-6 text-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-success/15 text-success"><CheckCircle2 size={22} aria-hidden="true" /></span>
          <h2 className="m-0 text-[15px] font-bold text-text">Nothing waiting for review</h2>
          <p className="m-0 max-w-[32ch] text-[12.5px] text-muted">Every test case is authorized. Group them into suites in the Test repository.</p>
        </section>
      )}
      {pending.map((tc, index) => (
        <TestCaseCard key={tc.id} testCase={tc} defaultOpen={index === 0} />
      ))}
      {authorized > 0 && (
        <p data-testid="tc-authorized-note" className="m-0 flex flex-wrap items-center justify-between gap-2 px-1 text-[12px] text-muted">
          {authorized} authorized {authorized === 1 ? 'test case is' : 'test cases are'} in the Test repository.
          <button type="button" className="text-accent-text underline" data-testid="tc-open-repository" onClick={() => setActiveTab('repository')}>Open Test repository</button>
        </p>
      )}
    </section>
  );
}
