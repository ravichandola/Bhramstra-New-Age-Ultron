import { AlertTriangle, CheckCircle2, Plus, ShieldCheck, XCircle } from 'lucide-react';
import { useState } from 'react';
import { CHECKPOINT_KINDS, CHECKPOINT_KIND_LABELS, kindNeedsValue } from '../../shared/checkpointKinds';
import { useSessionStore } from '../../store/useSessionStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { stepsNeedingAttention } from '../../testcase/generate';
import { buildTestCaseMarkdown, buildTestCasePlaywright } from '../../testcase/export';
import { ReportDownload } from '../export/ReportDownload';
import type { CheckpointKind } from '../../types/session';
import type { StepValidation, TestCase, TestCaseStatus, TestCaseStep } from '../../testcase/types';

const input =
  'w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[12.5px] text-text disabled:opacity-70';
const primaryBtn =
  'btn-primary inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] px-4 text-[13px] font-semibold disabled:opacity-50';
const ghostBtn =
  'btn-ghost inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-4 text-[13px] font-semibold text-text hover:border-accent disabled:opacity-50';

const STATUS_LABEL: Record<TestCaseStatus, string> = {
  draft: 'Draft: review needed',
  submitted: 'Waiting for test engineer',
  approved: 'Authorized',
  rejected: 'Rejected',
};
const STATUS_TONE: Record<TestCaseStatus, string> = {
  draft: 'bg-accent/15 text-accent-text',
  submitted: 'bg-accent/15 text-accent-text',
  approved: 'bg-success/15 text-success',
  rejected: 'bg-danger/15 text-danger',
};
const VALIDATION: Record<StepValidation, { label: string; tone: string }> = {
  passed: { label: 'Validated: passed', tone: 'bg-success/15 text-success' },
  failed: { label: 'Validated: failed', tone: 'bg-danger/15 text-danger' },
  observed: { label: 'As recorded: verify', tone: 'bg-accent/15 text-accent-text' },
  inferred: { label: 'Guess: please check', tone: 'bg-line text-muted' },
};

function StepCard({ step, locked }: { step: TestCaseStep; locked: boolean }) {
  const updateStep = useTestCaseStore((s) => s.updateStep);
  const v = VALIDATION[step.validation];
  return (
    <li
      data-testid={`tc-step-${step.step}`}
      className={`flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-card p-3 ${step.included ? '' : 'opacity-50'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11.5px] font-semibold text-muted">STEP {step.step}</span>
        <span className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${v.tone}`}>{v.label}</span>
          <label className="flex items-center gap-1 text-[11.5px] text-muted">
            <input
              type="checkbox"
              checked={step.included}
              disabled={locked}
              data-testid={`tc-include-${step.step}`}
              onChange={(e) => void updateStep(step.id, { included: e.target.checked })}
            />
            Keep
          </label>
        </span>
      </div>
      <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
        Action
        <input
          className={input}
          value={step.action}
          disabled={locked || !step.included}
          data-testid={`tc-action-${step.step}`}
          onChange={(e) => void updateStep(step.id, { action: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
        Expected result
        <textarea
          className={`${input} min-h-[56px] resize-y`}
          value={step.expected}
          disabled={locked || !step.included}
          data-testid={`tc-expected-${step.step}`}
          onChange={(e) => void updateStep(step.id, { expected: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Automated check
          <select
            className={input}
            value={step.assertion ?? ''}
            disabled={locked || !step.included}
            data-testid={`tc-check-${step.step}`}
            onChange={(e) => void updateStep(step.id, { assertion: (e.target.value || null) as CheckpointKind | null })}
          >
            <option value="">None (manual)</option>
            {CHECKPOINT_KINDS.map((k) => (
              <option key={k} value={k}>{CHECKPOINT_KIND_LABELS[k]}</option>
            ))}
          </select>
        </label>
        {step.assertion && kindNeedsValue(step.assertion) && (
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
            Check value
            <input
              className={input}
              value={step.assertValue}
              disabled={locked || !step.included}
              data-testid={`tc-value-${step.step}`}
              onChange={(e) => void updateStep(step.id, { assertValue: e.target.value })}
            />
          </label>
        )}
      </div>
      {step.assertion && step.assertion !== 'url_matches' && (
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Element the check looks at{step.frameSelector ? ' (inside an iframe)' : ''}
          <input
            className={`${input} font-mono text-[11.5px]`}
            value={step.target}
            disabled={locked || !step.included}
            data-testid={`tc-target-${step.step}`}
            onChange={(e) => void updateStep(step.id, { target: e.target.value })}
          />
          {step.fragile && (
            <span data-testid={`tc-fragile-${step.step}`} className="flex items-start gap-1 font-normal text-accent-text">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              Position-based selector. It may break when the layout changes. Prefer a data-testid, then paste it here.
            </span>
          )}
        </label>
      )}
      <p className="m-0 text-[11.5px] text-muted [overflow-wrap:anywhere]">
        Seen while recording: <span className="text-text">{step.observed}</span>
      </p>
    </li>
  );
}

function SignOff({ testCase }: { testCase: TestCase }) {
  const submit = useTestCaseStore((s) => s.submit);
  const decide = useTestCaseStore((s) => s.decide);
  const reopen = useTestCaseStore((s) => s.reopen);
  const setChecked = useTestCaseStore((s) => s.setChecked);
  const [author, setAuthor] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [comment, setComment] = useState('');
  const attention = stepsNeedingAttention(testCase).length;

  if (testCase.status === 'draft') {
    return (
      <section className="surface flex flex-col gap-3 p-4" aria-label="Submit for authorization">
        <h2 className="m-0 text-[14px] font-bold text-text">Submit for authorization</h2>
        {attention > 0 && (
          <p className="m-0 flex items-start gap-2 text-[12px] text-muted">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
            {attention} step{attention === 1 ? ' is' : 's are'} inferred or failed and not edited yet. Check them first.
          </p>
        )}
        <label className="flex items-start gap-2 text-[12px] text-text">
          <input type="checkbox" checked={!!testCase.authorChecked} data-testid="tc-author-checked" className="mt-0.5" onChange={(e) => void setChecked('author', e.target.checked)} />
          I checked every expected result against the spec or acceptance criteria, not just what the app did.
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Your name
          <input className={input} value={author} data-testid="tc-author" onChange={(e) => setAuthor(e.target.value)} />
        </label>
        <button type="button" className={primaryBtn} data-testid="tc-submit" onClick={() => void submit(author)}>
          <ShieldCheck size={15} aria-hidden="true" /> Submit to test engineer
        </button>
      </section>
    );
  }

  if (testCase.status === 'submitted') {
    return (
      <section className="surface flex flex-col gap-3 p-4" aria-label="Test engineer authorization">
        <h2 className="m-0 text-[14px] font-bold text-text">Test engineer authorization</h2>
        <p className="m-0 text-[12px] text-muted">
          Submitted by {testCase.submittedBy}. A different person must approve or reject.
        </p>
        <label className="flex items-start gap-2 text-[12px] text-text">
          <input type="checkbox" checked={!!testCase.reviewerChecked} data-testid="tc-reviewer-checked" className="mt-0.5" onChange={(e) => void setChecked('reviewer', e.target.checked)} />
          I checked the expected results against the spec. A green badge is not proof the app is right.
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Test engineer name
          <input className={input} value={reviewer} data-testid="tc-reviewer" onChange={(e) => setReviewer(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Comment (required to reject)
          <textarea className={`${input} min-h-[56px]`} value={comment} data-testid="tc-comment" onChange={(e) => setComment(e.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" className={ghostBtn} data-testid="tc-reject" onClick={() => void decide(reviewer, 'rejected', comment)}>
            <XCircle size={15} aria-hidden="true" /> Reject
          </button>
          <button type="button" className={primaryBtn} data-testid="tc-approve" onClick={() => void decide(reviewer, 'approved', comment)}>
            <CheckCircle2 size={15} aria-hidden="true" /> Authorize
          </button>
        </div>
        <button type="button" className="self-start text-[12px] text-muted underline" onClick={() => void reopen()}>
          Withdraw and edit again
        </button>
      </section>
    );
  }

  const approved = testCase.status === 'approved';
  return (
    <section data-testid="tc-decision" className="surface flex flex-col gap-2 p-4">
      <h2 className="m-0 flex items-center gap-2 text-[14px] font-bold text-text">
        {approved ? <CheckCircle2 size={18} className="text-success" aria-hidden="true" /> : <XCircle size={18} className="text-danger" aria-hidden="true" />}
        {approved ? 'Authorized' : 'Rejected'} by {testCase.reviewer}
      </h2>
      <p className="m-0 text-[12px] text-muted">
        Submitted by {testCase.submittedBy}
        {testCase.decidedAt ? ` · decided ${new Date(testCase.decidedAt).toLocaleString()}` : ''}
      </p>
      {testCase.reviewComment && <p className="m-0 text-[12.5px] text-text">{testCase.reviewComment}</p>}
      {!approved && (
        <button type="button" className={ghostBtn} data-testid="tc-reopen" onClick={() => void reopen()}>
          Reopen to fix
        </button>
      )}
    </section>
  );
}

function AuthorizedExport({ testCase }: { testCase: TestCase }) {
  const session = useSessionStore((s) => s.session);
  const actions = useSessionStore((s) => s.actions);
  const checkpoints = useSessionStore((s) => s.checkpoints);
  if (!session) return null;
  return (
    <section className="surface flex flex-col gap-2 p-4" data-testid="tc-export" aria-label="Export authorized test case">
      <h2 className="m-0 text-[14px] font-bold text-text">Export authorized test case</h2>
      <ReportDownload
        filenameBase={`test-case-${testCase.id.slice(0, 8)}`}
        formats={[
          { extension: 'spec.ts', label: 'Playwright (.spec.ts)', mimeType: 'text/typescript;charset=utf-8', serialize: () => buildTestCasePlaywright(testCase, session, actions, checkpoints) },
          { extension: 'md', label: 'Test case (.md)', mimeType: 'text/markdown;charset=utf-8', serialize: () => buildTestCaseMarkdown(testCase) },
        ]}
      />
    </section>
  );
}

/** Opens after Stop: the generated test case, editable, then submitted and authorized. */
export function ReviewTab() {
  const testCase = useTestCaseStore((s) => s.testCase);
  const error = useTestCaseStore((s) => s.error);
  const updateMeta = useTestCaseStore((s) => s.updateMeta);
  const addStep = useTestCaseStore((s) => s.addStep);
  const setActiveTab = useSessionStore((s) => s.setActiveTab);

  if (!testCase) {
    return (
      <section data-testid="tc-empty" className="surface flex flex-col gap-2 p-5 text-center">
        <h2 className="m-0 text-[15px] font-bold text-text">No test case yet</h2>
        <p className="m-0 text-[12.5px] text-muted">
          Record a journey and press Stop. The steps and their expected results are written for you here.
        </p>
        <button type="button" className={`${ghostBtn} self-center`} onClick={() => setActiveTab('overview')}>
          Go to Record
        </button>
      </section>
    );
  }

  const locked = testCase.status !== 'draft';
  return (
    <>
      <header className="flex items-center justify-between gap-2">
        <h1 className="m-0 text-[15px] font-bold text-text">Review test case</h1>
        <span data-testid="tc-status" className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${STATUS_TONE[testCase.status]}`}>
          {STATUS_LABEL[testCase.status]}
        </span>
      </header>
      {!locked && (
        <p className="m-0 text-[12.5px] text-muted">
          Generated from your journey. Fix any expected result that is wrong, remove steps you do not want, then submit.
        </p>
      )}
      <p
        data-testid="tc-snapshot-warning"
        className="m-0 flex items-start gap-2 rounded-[var(--radius-btn)] border border-accent/40 bg-accent/10 px-3 py-2 text-[12px] text-text"
      >
        <AlertTriangle size={14} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
        Expected results copy what the app did while you recorded. If the app had a bug then, the bug is written here as
        "expected". Compare each one with the requirement.
      </p>
      {error && (
        <div role="alert" data-testid="tc-error" className="rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-[12.5px] text-danger">
          {error}
        </div>
      )}

      <section className="surface flex flex-col gap-2 p-3" aria-label="Test case details">
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Title
          <input className={input} value={testCase.title} disabled={locked} data-testid="tc-title" onChange={(e) => void updateMeta({ title: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Objective
          <input className={input} value={testCase.objective} disabled={locked} onChange={(e) => void updateMeta({ objective: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Preconditions
          <input className={input} value={testCase.preconditions} disabled={locked} onChange={(e) => void updateMeta({ preconditions: e.target.value })} />
        </label>
      </section>

      <ol className="m-0 flex list-none flex-col gap-2.5 p-0" data-testid="tc-steps">
        {testCase.steps.map((step) => (
          <StepCard key={step.id} step={step} locked={locked} />
        ))}
      </ol>
      {!locked && (
        <button type="button" className={ghostBtn} data-testid="tc-add-step" onClick={() => void addStep()}>
          <Plus size={15} aria-hidden="true" /> Add a step
        </button>
      )}

      <SignOff testCase={testCase} />
      {testCase.status === 'approved' && <AuthorizedExport testCase={testCase} />}
    </>
  );
}
