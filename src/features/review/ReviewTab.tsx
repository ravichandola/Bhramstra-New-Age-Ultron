import { StepWaitSelect } from './StepWaitSelect';
import { TableCheckForm } from '../overview/TableCheckForm';
import { describeTableCheck } from '../../tables/describe';
import { Badge, Button, EmptyState, PAGE_TITLE, type BadgeTone, ThemedSelect } from '@bhramastra/ui';
import { AlertTriangle, ArrowDown, ArrowUp, Check, CheckCircle2, ChevronDown, ExternalLink, FolderInput, ClipboardList, ListChecks, Copy, CornerUpLeft, GripVertical, Plus, ShieldCheck, Trash2, Users, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, useMemo } from 'react';
import { adminConsoleUrl, openAdminConsole, sharedCaseLink } from '../../backend/adminConsole';
import { selectableKinds, CHECKPOINT_KIND_LABELS, kindNeedsValue } from '../../shared/checkpointKinds';
import { confirmAction, confirmAndDelete, notify } from '../../shared/confirm';
import { db } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';
import { branchLabel } from '../../testcase/branches';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { withCopied } from '../../testcase/transfer';
import { pageProblems, type PageProblem } from '../../testcase/pages';
import { useSyncStore } from '../../store/useSyncStore';
import { canReview, type ShareTarget } from '../../backend/shareTarget';
import { buildTestCaseMarkdown, buildTestCasePlaywright } from '../../testcase/export';
import { stepsNeedingAttention } from '../../testcase/generate';
import { useFeature } from '../../store/useFeatureStore';
import { BulkReviewPanel } from './BulkReviewPanel';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase, TestCaseStatus, TestCaseStep } from '../../testcase/types';
import type { ActionItem, CheckpointItem, CheckpointKind, RecordingSession } from '../../types/session';
import { ReportDownload } from '../export/ReportDownload';
import { DataSetsSection } from './DataSetsSection';
import { lowCoverage, testCaseCoverage } from '../../regression/coverage';
import { isBlockStep } from '../../blocks/model';
import { useElementStore } from '../../store/useElementStore';
import { createPreparer } from '../regression/preparer';
import { readyBlocks, useBlockStore } from '../../store/useBlockStore';
import { BlockStepRow, InsertBlock, SaveAsBlock } from './BlockSteps';

const field =
  'w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent disabled:opacity-70';
/** Text areas grow with their text, so nothing is cut off and short text leaves no empty rows. */
const area = `${field} field-sizing-content min-h-[40px] resize-none`;
const label = 'flex flex-col gap-1 text-[12px] font-medium text-muted';

const STATUS: Record<TestCaseStatus, { text: string; tone: BadgeTone }> = {
  draft: { text: 'Draft', tone: 'accent' },
  submitted: { text: 'In review', tone: 'warning' },
  approved: { text: 'Authorized', tone: 'success' },
  rejected: { text: 'Rejected', tone: 'danger' },
};

/** One word per step: what the reviewer still has to do, or that it is done. */
function stepState(step: TestCaseStep): { text: string; tone: BadgeTone } {
  if (step.validation === 'failed') return { text: 'Failed', tone: 'danger' };
  if (step.edited || step.validation === 'passed') return { text: 'Checked', tone: 'success' };
  return { text: 'To verify', tone: 'accent' };
}

/** Clicks the recorder was unsure about: leave them all out at once, and bring them back if that was too much. */
function UnsureClicksBar({ testCase }: { testCase: TestCase }) {
  const updateStep = useTestCaseStore((s) => s.updateStep);
  const unsure = testCase.steps.filter((s) => s.unsureClick);
  const kept = unsure.filter((s) => s.included);
  const left = unsure.filter((s) => !s.included);
  if (!unsure.length) return null;
  const setIncluded = async (steps: TestCaseStep[], included: boolean) => {
    for (const s of steps) await updateStep(testCase.id, s.id, { included });
  };
  return (
    <div role="note" data-testid="tc-unsure-bar" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-warning/10 px-4 py-2 text-[12.5px] text-text">
      <span>{kept.length > 0 ? `${kept.length} ${kept.length === 1 ? 'click' : 'clicks'} the recorder was unsure about. They are skipped on replay if the element is missing.` : 'Unsure clicks are left out.'}</span>
      {kept.length > 0 && (
        <button type="button" data-testid="tc-unsure-leave-out" className="min-h-[44px] font-semibold text-accent-text hover:underline" onClick={() => void setIncluded(kept, false)}>
          Leave out all {kept.length}
        </button>
      )}
      {left.length > 0 && (
        <button type="button" data-testid="tc-unsure-bring-back" className="min-h-[44px] font-semibold text-accent-text hover:underline" onClick={() => void setIncluded(left, true)}>
          Bring back {left.length}
        </button>
      )}
    </div>
  );
}

/** Drag data type for reordering steps, so a drop of anything else (text, files) is ignored. */
const STEP_DRAG = 'application/x-bhramastra-step';
/** The test case the dragged step is in, so a drop on another card moves it there. */
const STEP_DRAG_FROM = 'application/x-bhramastra-step-from';

const stepTool =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-btn)] text-muted hover:bg-bg hover:text-text disabled:opacity-40 disabled:hover:bg-transparent';

/** Move up / down, copy and delete for one step. Real buttons, so keyboard and screen readers can reorder too. */
function StepTools({ tcId, step, index, count }: { tcId: string; step: TestCaseStep; index: number; count: number }) {
  const moveStep = useTestCaseStore((s) => s.moveStep);
  const duplicateStep = useTestCaseStore((s) => s.duplicateStep);
  const deleteStep = useTestCaseStore((s) => s.deleteStep);
  const [sending, setSending] = useState(false);
  const remove = async () => {
    const yes = await confirmAction({ title: `Delete step ${step.step}?`, description: 'The step is removed from this test case. To keep it but leave it out, use Remove step instead.', confirmLabel: 'Delete step', tone: 'danger' });
    if (yes) await deleteStep(tcId, step.id);
  };
  return (
    <div role="group" aria-label={`Arrange step ${step.step}`} className="flex flex-wrap items-center gap-1">
      <button type="button" className={stepTool} aria-label={`Move step ${step.step} up`} title="Move up" disabled={index === 0} data-testid={`tc-move-up-${step.step}`} onClick={() => void moveStep(tcId, step.id, index - 1)}>
        <ArrowUp size={15} aria-hidden="true" />
      </button>
      <button type="button" className={stepTool} aria-label={`Move step ${step.step} down`} title="Move down" disabled={index === count - 1} data-testid={`tc-move-down-${step.step}`} onClick={() => void moveStep(tcId, step.id, index + 1)}>
        <ArrowDown size={15} aria-hidden="true" />
      </button>
      <button type="button" className={stepTool} aria-label={`Copy step ${step.step}`} title="Copy" data-testid={`tc-duplicate-${step.step}`} onClick={() => void duplicateStep(tcId, step.id)}>
        <Copy size={15} aria-hidden="true" />
      </button>
      <button type="button" className={`${stepTool} hover:text-danger`} aria-label={`Delete step ${step.step}`} title="Delete" data-testid={`tc-delete-${step.step}`} onClick={() => void remove()}>
        <Trash2 size={15} aria-hidden="true" />
      </button>
      <button type="button" className={stepTool} aria-label={`Copy or move step ${step.step} to another test case`} title="Copy or move to another test case" aria-expanded={sending} data-testid={`tc-transfer-open-${step.step}`} onClick={() => setSending(!sending)}>
        <FolderInput size={15} aria-hidden="true" />
      </button>
      {sending && <TransferStep tcId={tcId} step={step} onDone={() => setSending(false)} />}
    </div>
  );
}

/** Pick another draft and a place in it, then copy or move the step there. */
function TransferStep({ tcId, step, onDone }: { tcId: string; step: TestCaseStep; onDone: () => void }) {
  const testCases = useTestCaseStore((s) => s.testCases);
  const transfer = useTestCaseStore((s) => s.transferStep);
  const workspaceId = useSyncStore((s) => s.workspaceId);
  const target = useSyncStore((s) => s.target);
  const source = testCases.find((t) => t.id === tcId);
  const recording = useSource(source?.sessionId ?? '', source?.recording);
  const others = testCases.filter((t) => t.id !== tcId && (!t.workspaceId || t.workspaceId === workspaceId) && !lockedFor(t, t.workspaceId && target?.workspaceId === t.workspaceId ? target : null));
  const [toId, setToId] = useState(others[0]?.id ?? '');
  const to = others.find((t) => t.id === toId) ?? others[0];
  const [at, setAt] = useState('end');
  if (!to) {
    return <p className="m-0 w-full text-[12.5px] text-muted" data-testid="tc-transfer-none">There is no other draft test case. Record another journey, or reopen one.</p>;
  }
  const positions = [...to.steps.map((s, i) => ({ value: String(i), label: `Before step ${s.step}` })), { value: 'end', label: 'At the end' }];
  const send = async (mode: 'copy' | 'move') => {
    const snapshot = recording ? snapshotRecording(recording.session, recording.actions, recording.checkpoints) : null;
    const index = at === 'end' ? to.steps.length : Number(at);
    if (await transfer(tcId, step.id, to.id, index, mode, snapshot)) {
      notify(`${mode === 'copy' ? 'Copied' : 'Moved'} the step to "${to.title || 'Untitled test case'}"`);
      onDone();
    }
  };
  return (
    <div className="flex w-full flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-card p-3" data-testid="tc-transfer">
      <ThemedSelect id={`tc-transfer-to-${tcId}-${step.id}`} testId="tc-transfer-target" ariaLabel="Test case to send the step to" value={to.id} options={others.map((t) => ({ value: t.id, label: t.title || 'Untitled test case' }))} onChange={(value) => { setToId(value); setAt('end'); }} />
      <ThemedSelect id={`tc-transfer-at-${tcId}-${step.id}`} testId="tc-transfer-at" ariaLabel="Where to put it" value={at} options={positions} onChange={setAt} />
      <p className="m-0 text-[11.5px] text-muted">If it lands on another page than it was recorded on, the step says so and offers to open that page.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" data-testid="tc-transfer-copy" onClick={() => void send('copy')}>Copy there</Button>
        <Button data-testid="tc-transfer-move" onClick={() => void send('move')}>Move there</Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}

function StepRow({ tcId, step, index, count, locked, open, onToggle, page, onOpenPage }: { tcId: string; step: TestCaseStep; index: number; count: number; locked: boolean; open: boolean; onToggle: () => void; page?: PageProblem; onOpenPage: (stepId: string, route: string) => void }) {
  const updateStep = useTestCaseStore((s) => s.updateStep);
  const moveStep = useTestCaseStore((s) => s.moveStep);
  const transferStep = useTestCaseStore((s) => s.transferStep);
  const [more, setMore] = useState(false);
  const [dropTarget, setDropTarget] = useState(false);
  const state = stepState(step);
  const disabled = locked || !step.included;
  const side = useTestCaseStore((s) => branchLabel(s.testCases.find((t) => t.id === tcId)?.steps ?? [], step));
  /** An If is built in the web editor; here it is shown, moved or removed, not rewritten. */
  const fixed = disabled || step.decision === true;
  const accepts = (e: DragEvent) => !locked && e.dataTransfer.types.includes(STEP_DRAG);
  return (
    <li
      data-testid={`tc-step-${step.step}`}
      className={`border-b border-line last:border-b-0 ${step.included ? '' : 'opacity-50'} ${dropTarget ? 'bg-accent/10' : ''}`}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        setDropTarget(true);
      }}
      onDragLeave={() => setDropTarget(false)}
      onDrop={(e) => {
        setDropTarget(false);
        if (!accepts(e)) return;
        e.preventDefault();
        const dragged = e.dataTransfer.getData(STEP_DRAG);
        const from = e.dataTransfer.getData(STEP_DRAG_FROM);
        if (!dragged || dragged === step.id) return;
        if (from && from !== tcId) void transferStep(from, dragged, tcId, index, 'move');
        else void moveStep(tcId, dragged, index);
      }}
    >
      <div className="flex items-stretch">
        {!locked && (
          // Pointer shortcut only; the Move up / Move down buttons do the same from the keyboard.
          <span
            draggable
            aria-hidden="true"
            title="Drag to reorder"
            data-testid={`tc-drag-${step.step}`}
            onDragStart={(e) => {
              e.dataTransfer.setData(STEP_DRAG, step.id);
              e.dataTransfer.setData(STEP_DRAG_FROM, tcId);
              e.dataTransfer.effectAllowed = 'move';
            }}
            className="flex w-6 shrink-0 cursor-grab items-start justify-center pt-3.5 text-muted hover:text-text active:cursor-grabbing"
          >
            <GripVertical size={14} />
          </span>
        )}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          data-testid={`tc-toggle-${step.step}`}
          className={`flex min-w-0 flex-1 items-start gap-3 py-3 pr-4 text-left hover:bg-bg/60 ${locked ? 'pl-4' : 'pl-0'}`}
        >
          <span className="mt-0.5 w-4 shrink-0 text-right font-mono text-[12px] text-muted">{step.step}</span>
          <span className="min-w-0 flex-1">
            {side && <span data-testid={`tc-branch-${step.step}`} className="block text-[11.5px] font-semibold text-accent-text">{side}</span>}
            <span className={`block text-[13px] font-medium leading-snug text-text [overflow-wrap:anywhere] ${open ? 'line-clamp-1' : 'line-clamp-2'} ${step.included ? '' : 'line-through'}`}>
              {step.action || 'Untitled step'}
            </span>
            {!open && (
              <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-snug text-muted [overflow-wrap:anywhere]">
                {step.expected || 'Expected result not written'}
              </span>
            )}
          </span>
          <Badge tone={state.tone} size="small" className="mt-0.5 shrink-0">{state.text}</Badge>
        </button>
        {step.unsureClick && !locked && (
          <span className="flex shrink-0 items-start gap-2 py-2.5 pr-3">
            <Badge tone="warning" size="small" className="mt-1" data-testid={`tc-unsure-${step.step}`}>Unsure click</Badge>
            <button
              type="button"
              data-testid={`tc-keep-${step.step}`}
              title="This click was meant: replay it and fail if the element is missing"
              className="min-h-[44px] px-1 text-[12px] font-semibold text-accent-text hover:underline"
              onClick={() => void updateStep(tcId, step.id, { unsureClick: undefined, optional: undefined })}
            >
              Keep
            </button>
          </span>
        )}
      </div>

      {page && !locked && (
        <div role="note" data-testid={`tc-page-warning-${step.step}`} className="mx-4 mb-3 flex flex-col gap-1.5 rounded-[var(--radius-btn)] border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] leading-snug text-text [overflow-wrap:anywhere]">
          <span className="flex items-start gap-2">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
            <span>Recorded on <code>{page.recorded}</code>, but the test is on <code>{page.current}</code> here.{page.fixable ? '' : ' That address changes on every run, so add the steps that lead there.'}</span>
          </span>
          {page.fixable && (
            <button type="button" className="min-h-[44px] self-start font-semibold text-accent-text hover:underline" data-testid={`tc-page-fix-${step.step}`} onClick={() => onOpenPage(step.id, page.recorded)}>
              Open that page first
            </button>
          )}
        </div>
      )}

      {open && (
        <div className="animate-pop flex flex-col gap-3 bg-bg/40 px-4 pb-4 pt-2">
          {step.decision && <p className="m-0 text-[12px] text-muted">This step chooses which steps run next. Change its condition and sides in the web editor.</p>}
          <label className={label}>
            Action
            <textarea rows={1} className={area} value={step.action} disabled={fixed} data-testid={`tc-action-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { action: e.target.value })} />
          </label>
          <label className={label}>
            Expected result
            <textarea className={`${area} min-h-[60px]`} value={step.expected} disabled={fixed} data-testid={`tc-expected-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { expected: e.target.value })} />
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
          {!locked && <StepTools tcId={tcId} step={step} index={index} count={count} />}

          {(more || locked) && (
            <div className="flex flex-col gap-3 rounded-[var(--radius-btn)] border border-line bg-card p-3">
              <div className="flex flex-col gap-3">
                <div className={label}>
                  Automated check
                  <ThemedSelect
                    id={`tc-check-${tcId}-${step.id}`}
                    testId={`tc-check-${step.step}`}
                    ariaLabel="Automated check"
                    value={step.assertion ?? ''}
                    disabled={fixed}
                    options={[{ value: '', label: 'None (manual)' }, ...selectableKinds(step.assertion).map((k) => ({ value: k, label: CHECKPOINT_KIND_LABELS[k] }))]}
                    onChange={(value) => void updateStep(tcId, step.id, { assertion: (value || null) as CheckpointKind | null })}
                  />
                </div>
                {step.assertion === 'table' && step.table && (
                  <TableCheckForm
                    id={`tc-table-${step.step}`}
                    spec={step.table}
                    disabled={fixed}
                    onChange={(table) => void updateStep(tcId, step.id, { table, assertValue: describeTableCheck(table) })}
                  />
                )}
                {step.assertion && kindNeedsValue(step.assertion) && (
                  <label className={label}>
                    Data
                    <textarea rows={1} className={area} value={step.assertValue} disabled={fixed} data-testid={`tc-value-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { assertValue: e.target.value })} />
                  </label>
                )}
              </div>
              {step.assertion && step.assertion !== 'url_matches' && (
                <label className={label}>
                  Element{step.frameSelector ? ' (in iframe)' : ''}
                  <textarea rows={1} className={`${area} font-mono text-[12px]`} value={step.target} disabled={fixed} data-testid={`tc-target-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { target: e.target.value })} />
                  {step.fragile && (
                    <span data-testid={`tc-fragile-${step.step}`} className="flex items-start gap-1.5 text-[11.5px] text-accent-text">
                      <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
                      May break if the layout changes. Use a data-testid if you can.
                    </span>
                  )}
                </label>
              )}
              <label className="flex cursor-pointer items-start gap-2 text-[12.5px] text-text">
                <input type="checkbox" className="mt-0.5" checked={step.optional === true} disabled={fixed} data-testid={`tc-optional-${step.step}`} onChange={(e) => void updateStep(tcId, step.id, { optional: e.target.checked })} />
                <span>
                  Only when it appears
                  <span className="block text-[11.5px] text-muted">For a popup or prompt that shows on some runs only (KYC, survey, offer). The test skips it when it does not show, instead of failing.</span>
                </span>
              </label>
              <StepWaitSelect step={step} disabled={fixed} onChange={(wait) => void updateStep(tcId, step.id, wait)} />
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

/** The open workspace when this test case is shared in it; null for a local test case or another workspace. */
function useShared(testCase: TestCase): ShareTarget | null {
  const target = useSyncStore((s) => s.target);
  return testCase.workspaceId && target?.workspaceId === testCase.workspaceId ? target : null;
}

/** Someone else's shared draft (sent back to them) is read-only here. */
function lockedFor(testCase: TestCase, shared: ShareTarget | null): boolean {
  return testCase.status !== 'draft' || (!!testCase.workspaceId && (!shared || (!!testCase.authorId && testCase.authorId !== shared.userId)));
}

/** Why a decision did not go through, shown beside the buttons so it is seen without scrolling a long card. */
function DecisionError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" data-testid="tc-error" className="rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{message}</div>
  );
}

function Decision({ testCase, error, onAttempt }: { testCase: TestCase; error: string | null; onAttempt: () => void }) {
  const source = useSource(testCase.sessionId, testCase.recording);
  const shared = useShared(testCase);
  const openTarget = useSyncStore((s) => s.target);
  const syncPhase = useSyncStore((s) => s.phase);
  const submit = useTestCaseStore((s) => s.submit);
  const decide = useTestCaseStore((s) => s.decide);
  const reopen = useTestCaseStore((s) => s.reopen);
  const setChecked = useTestCaseStore((s) => s.setChecked);
  const [author, setAuthor] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [comment, setComment] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const checkRef = useRef<HTMLInputElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);

  /** Run a decision; if it was refused, put the cursor on the field that needs fixing. */
  const attempt = async (run: () => Promise<boolean>, missing: () => HTMLElement | null) => {
    onAttempt();
    const done = await run();
    if (!done) missing()?.focus();
  };

  const confirmBox = (testId: string, checked: boolean, onChange: (v: boolean) => void, text: string) => (
    <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-snug text-text">
      <input ref={checkRef} type="checkbox" checked={checked} data-testid={testId} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" onChange={(e) => onChange(e.target.checked)} />
      {text}
    </label>
  );

  const snapshot = () => (source ? snapshotRecording(source.session, source.actions, source.checkpoints) : null);
  const sentBack = testCase.status === 'draft' && !!testCase.workspaceId && !!testCase.reviewComment && !!testCase.reviewer;
  // Where a submit goes: the test case's workspace if it is shared, else the open one (if any).
  const submitTo = testCase.workspaceId ? shared : openTarget;

  if (testCase.status === 'draft') {
    if (lockedFor(testCase, shared)) {
      return (
        <p data-testid="tc-shared-draft" className="m-0 text-[12.5px] text-muted">
          {sentBack && shared
            ? <>Sent back to <span className="font-semibold text-text">{testCase.submittedBy ?? 'its author'}</span> to fix. Only they can change it.</>
            : 'Open the workspace this test case is shared in to change it.'}
        </p>
      );
    }
    return (
      <div className="flex flex-col gap-3" aria-label="Submit for authorization">
        {sentBack && (
          <p data-testid="tc-sent-back" className="m-0 flex items-start gap-2 rounded-[var(--radius-btn)] border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px] text-text">
            <CornerUpLeft size={14} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
            <span><span className="font-semibold">{testCase.reviewer}</span> sent this back: “{testCase.reviewComment}”</span>
          </p>
        )}
        {confirmBox('tc-author-checked', !!testCase.authorChecked, (v) => void setChecked(testCase.id, 'author', v), 'I compared the expected results with the spec.')}
        {submitTo ? (
          <p data-testid="tc-share-note" className="m-0 flex items-center gap-2 text-[12px] text-muted">
            <Users size={13} aria-hidden="true" /> Shared with {submitTo.workspaceName} as {submitTo.userName}.
          </p>
        ) : (
          <input ref={nameRef} className={field} placeholder="Your name" aria-label="Your name" value={author} data-testid="tc-author" onChange={(e) => setAuthor(e.target.value)} />
        )}
        <Button variant="primary" block data-testid="tc-submit" onClick={() => void attempt(
          () => submit(testCase.id, author, snapshot()),
          () => (!submitTo && !author.trim() ? nameRef.current : !testCase.authorChecked ? checkRef.current : null)
        )}>
          <ShieldCheck size={15} aria-hidden="true" /> Submit for authorization
        </Button>
        <DecisionError message={error} />
      </div>
    );
  }

  if (testCase.status === 'submitted' && shared) {
    const mine = testCase.authorId === shared.userId;
    const approvedByMe = testCase.approvals?.some((a) => a.userId === shared.userId) ?? false;
    const needed = testCase.approvalsNeeded ?? 1;
    const given = testCase.approvals?.length ?? 0;
    const mayDecide = canReview(shared.role) && !approvedByMe && (!mine || shared.allowSelfApproval);
    return (
      <div className="flex flex-col gap-3" aria-label="Authorization">
        <p className="m-0 text-[12.5px] text-muted">
          Submitted by <span className="font-semibold text-text">{mine ? 'you' : testCase.submittedBy}</span> to {shared.workspaceName}.
          {needed > 1 && <span data-testid="tc-approvals"> {given} of {needed} approvals{given ? ` (${testCase.approvals!.map((a) => a.name).join(', ')})` : ''}.</span>}
        </p>
        {testCase.pendingDecision ? (
          <p data-testid="tc-pending" role="status" className="m-0 text-[12.5px] text-text">
            {syncPhase === 'offline' ? 'Your decision is saved. It is sent when you are back online.' : 'Sending your decision…'}
          </p>
        ) : mayDecide ? (
          <>
            {lowCoverage(testCaseCoverage(testCase)) && (
              <p data-testid="tc-low-coverage" className="m-0 flex items-start gap-2 text-[12px] leading-snug text-accent-text">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                Only {testCaseCoverage(testCase).asserted} of {testCaseCoverage(testCase).steps} steps have an automated check. In a regression run this test would mostly prove the steps can be clicked, not that the results are right.
              </p>
            )}
            {confirmBox('tc-reviewer-checked', !!testCase.reviewerChecked, (v) => void setChecked(testCase.id, 'reviewer', v), 'I compared the expected results with the spec.')}
            <textarea ref={commentRef} className={`${area} min-h-[52px]`} placeholder="Comment (needed to send back or reject)" aria-label="Comment" value={comment} data-testid="tc-comment" onChange={(e) => setComment(e.target.value)} />
            <Button variant="primary" block data-testid="tc-approve" onClick={() => void attempt(() => decide(testCase.id, shared.userName, 'approved', comment), () => (testCase.reviewerChecked ? null : checkRef.current))}>
              <CheckCircle2 size={15} aria-hidden="true" /> Authorize
            </Button>
            <div className="grid grid-cols-2 gap-2.5">
              <Button block data-testid="tc-send-back" onClick={() => void attempt(() => decide(testCase.id, shared.userName, 'sent_back', comment), () => (comment.trim() ? null : commentRef.current))}>
                <CornerUpLeft size={15} aria-hidden="true" /> Send back
              </Button>
              <Button block data-testid="tc-reject" onClick={() => void attempt(() => decide(testCase.id, shared.userName, 'rejected', comment), () => (comment.trim() ? null : commentRef.current))}>
                <XCircle size={15} aria-hidden="true" /> Reject
              </Button>
            </div>
            <DecisionError message={error} />
          </>
        ) : (
          <p data-testid="tc-waiting" className="m-0 text-[12.5px] text-text">
            {approvedByMe
              ? 'You authorized this. It needs one more reviewer.'
              : mine
                ? 'Waiting for a reviewer. You submitted it, so someone else must authorize it.'
                : 'Waiting for a reviewer. Only reviewers, admins and the owner can authorize test cases.'}
          </p>
        )}
        {mine && !testCase.pendingDecision && (
          <button type="button" className="self-start text-[12px] text-muted underline hover:text-text" data-testid="tc-withdraw" onClick={() => void reopen(testCase.id)}>Withdraw and edit</button>
        )}
      </div>
    );
  }

  if (testCase.status === 'submitted' && testCase.workspaceId) {
    return <p data-testid="tc-shared-elsewhere" className="m-0 text-[12.5px] text-muted">Submitted by {testCase.submittedBy}. Open the workspace it is shared in to review it.</p>;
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
        <input ref={nameRef} className={field} placeholder="Authorized tester name" aria-label="Authorized tester name" value={reviewer} data-testid="tc-reviewer" onChange={(e) => setReviewer(e.target.value)} />
        <textarea ref={commentRef} className={`${area} min-h-[52px]`} placeholder="Comment (needed to reject)" aria-label="Comment" value={comment} data-testid="tc-comment" onChange={(e) => setComment(e.target.value)} />
        <div className="grid grid-cols-2 gap-2.5">
          <Button block data-testid="tc-reject" onClick={() => void attempt(() => decide(testCase.id, reviewer, 'rejected', comment), () => (!reviewer.trim() ? nameRef.current : comment.trim() ? null : commentRef.current))}>
            <XCircle size={15} aria-hidden="true" /> Reject
          </Button>
          <Button variant="primary" block data-testid="tc-approve" onClick={() => void attempt(() => decide(testCase.id, reviewer, 'approved', comment, snapshot()), () => (!reviewer.trim() ? nameRef.current : testCase.reviewerChecked ? null : checkRef.current))}>
            <CheckCircle2 size={15} aria-hidden="true" /> Authorize
          </Button>
        </div>
        <DecisionError message={error} />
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
      {!approved && (!testCase.workspaceId || (shared && (!testCase.authorId || testCase.authorId === shared.userId))) && (
        <Button block data-testid="tc-reopen" onClick={() => void reopen(testCase.id)}>Reopen to fix</Button>
      )}
    </div>
  );
}

interface Source { session: RecordingSession; actions: ActionItem[]; checkpoints: CheckpointItem[] }

/** The recording behind a test case: live if it is the current one, else its saved run snapshot. */
function useSource(sessionId: string, shared?: TestCase['recording']): Source | null {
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
  const base = isCurrent && session ? { session, actions, checkpoints } : saved;
  // Steps copied from another test case live only in the test case's own recording.
  if (base) return shared ? withCopied(base, shared) : base;
  // A test case from a teammate carries its own (redacted) recording.
  return shared ? { session: shared.session, actions: shared.actions, checkpoints: shared.checkpoints } : null;
}

function AuthorizedExport({ testCase: stored }: { testCase: TestCase }) {
  const blocks = useBlockStore((s) => s.blocks);
  const elements = useElementStore((s) => s.elements);
  // Blocks and shared elements are applied first, so the exported spec runs what a regression run runs. Data rows
  // are not: this one file is data-driven instead.
  const testCase = createPreparer({ elements, blocks: readyBlocks(blocks) })([{ ...stored, dataSets: undefined }])[0]!;
  const saved = useSource(testCase.sessionId, testCase.recording);
  const source = stored.steps.some((st) => st.blockId) && testCase.recording ? testCase.recording : saved ?? testCase.recording;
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
  const shareDraft = useTestCaseStore((s) => s.shareDraft);
  const reloadShared = useTestCaseStore((s) => s.reloadShared);
  const target = useSyncStore((s) => s.target);
  const [sharing, setSharing] = useState(false);
  const session = useSessionStore((s) => s.session);
  const actions = useSessionStore((s) => s.actions);
  const checkpoints = useSessionStore((s) => s.checkpoints);
  const [open, setOpen] = useState(defaultOpen);
  const [stepsOpen, setStepsOpen] = useState(testCase.steps.length <= 8);
  const [openStep, setOpenStep] = useState<string | null>(null);
  const [blockMode, setBlockMode] = useState<'save' | 'insert' | null>(null);
  // A refused decision shows its message beside the buttons; any other error stays at the top of the card.
  const [decisionAsked, setDecisionAsked] = useState(false);
  useEffect(() => {
    if (!error) setDecisionAsked(false);
  }, [error]);
  const shared = useShared(testCase);
  const source = useSource(testCase.sessionId, testCase.recording);
  const blockError = useBlockStore((s) => s.error);
  const blocks = useBlockStore((s) => s.blocks);
  const openPageBefore = useTestCaseStore((s) => s.openPageBefore);
  const pages = useMemo(
    () => (source && testCase.status === 'draft' ? pageProblems(testCase, { session: source.session, actions: source.actions, checkpoints: source.checkpoints }, blocks) : null),
    [testCase, source?.session, source?.actions, source?.checkpoints, blocks]
  );
  const openPage = (stepId: string, route: string) =>
    void openPageBefore(testCase.id, stepId, route, source ? snapshotRecording(source.session, source.actions, source.checkpoints) : null);

  const locked = lockedFor(testCase, shared);
  const kept = testCase.steps.filter((s) => s.included).length;
  const toVerify = stepsNeedingAttention(testCase).length;
  const st = STATUS[testCase.status];
  const isCurrent = session?.id === testCase.sessionId;

  const onRegenerate = async () => {
    if (!session) return;
    const ok = await confirmAction({
      title: 'Rebuild this test case?',
      description: 'Your edits are replaced by a fresh version generated from the recording.',
      note: 'Edits you made to this test case will be replaced and cannot be recovered.',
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
        <Badge data-testid="tc-status" tone={st.tone} className="shrink-0">{st.text}</Badge>
      </button>

      {open && (
        <div className="border-t border-line">
          {error && !decisionAsked && (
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

          <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-line bg-bg/40 px-4 py-2">
            <button
              type="button"
              aria-expanded={stepsOpen}
              aria-controls={`tc-steps-${testCase.id}`}
              data-testid="tc-steps-toggle"
              onClick={() => setStepsOpen((value) => !value)}
              className="inline-flex min-h-[44px] items-center gap-1 text-left text-[12.5px] font-semibold text-accent-text"
            >
              <ChevronDown size={15} aria-hidden="true" className={`shrink-0 transition-transform ${stepsOpen ? '' : '-rotate-90'}`} />
              {stepsOpen ? 'Hide' : 'Show'} {testCase.steps.length} steps{toVerify > 0 ? ` · ${toVerify} to verify` : ''}
            </button>
            {!locked && (
              <div className="ml-auto flex items-center">
                <button type="button" aria-pressed={blockMode === 'save'} className="inline-flex min-h-[44px] items-center px-2 text-[12.5px] font-semibold text-accent-text hover:underline" data-testid="tc-save-block-open" onClick={() => { setStepsOpen(true); setBlockMode(blockMode === 'save' ? null : 'save'); }}>
                  Save as block
                </button>
                <button type="button" aria-pressed={blockMode === 'insert'} className="inline-flex min-h-[44px] items-center px-2 text-[12.5px] font-semibold text-accent-text hover:underline" data-testid="tc-insert-block-open" onClick={() => { setStepsOpen(true); setBlockMode(blockMode === 'insert' ? null : 'insert'); }}>
                  Insert block
                </button>
                <button type="button" className="inline-flex min-h-[44px] items-center gap-1 px-2 text-[12.5px] font-semibold text-accent-text hover:underline" data-testid="tc-add-step" onClick={() => { setStepsOpen(true); void addStep(testCase.id); }}>
                  <Plus size={13} aria-hidden="true" /> Add
                </button>
              </div>
            )}
          </div>
          {!locked && stepsOpen && blockMode === 'save' && (
            <SaveAsBlock
              testCase={testCase}
              recording={() => (source ? snapshotRecording(source.session, source.actions, source.checkpoints) : null)}
              onDone={() => setBlockMode(null)}
            />
          )}
          {!locked && stepsOpen && blockMode === 'insert' && <InsertBlock testCase={testCase} onDone={() => setBlockMode(null)} />}
          {!locked && blockMode && blockError && !error && (
            <p role="alert" data-testid="tc-block-error" className="m-0 px-4 py-2 text-[12.5px] text-danger">{blockError}</p>
          )}
          {!locked && stepsOpen && <UnsureClicksBar testCase={testCase} />}
          <ol id={`tc-steps-${testCase.id}`} hidden={!stepsOpen} className="m-0 list-none p-0" data-testid="tc-steps">
            {testCase.steps.map((step, index) =>
              isBlockStep(step) ? (
                // Under review the block's steps show opened, so the reviewer sees what actually runs.
                <BlockStepRow key={step.id} tcId={testCase.id} step={step} locked={locked} defaultOpen={testCase.status === 'submitted'} />
              ) : (
                <StepRow key={step.id} tcId={testCase.id} step={step} index={index} count={testCase.steps.length} locked={locked} open={openStep === step.id} onToggle={() => setOpenStep(openStep === step.id ? null : step.id)} page={pages?.get(step.id)} onOpenPage={openPage} />
              )
            )}
          </ol>

          <DataSetsSection testCase={testCase} locked={locked} recording={source ?? undefined} />

          <div className="flex flex-col gap-3 border-t border-line px-4 py-4">
            {!locked && (
              <p data-testid="tc-snapshot-warning" className="m-0 flex items-start gap-2 text-[12px] leading-snug text-muted">
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
                Expected results copy what the app did while recording. A bug seen then is written as "expected". Check each against the requirement.
              </p>
            )}
            <Decision testCase={testCase} error={decisionAsked ? error : null} onAttempt={() => setDecisionAsked(true)} />
            {testCase.status === 'approved' && <AuthorizedExport testCase={testCase} />}
            <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted">
              {testCase.workspaceId && (() => {
                const url = sharedCaseLink(testCase.workspaceId, testCase.id);
                return url ? (
                  <button
                    type="button"
                    data-testid="tc-open-web-editor"
                    className="inline-flex items-center gap-1 text-accent-text underline hover:text-text"
                    onClick={() => openAdminConsole(url)}
                  >
                    <ExternalLink size={12} aria-hidden="true" /> Open in web editor
                  </button>
                ) : null;
              })()}
              {!testCase.workspaceId && testCase.status === 'draft' && target && adminConsoleUrl() && (
                <button
                  type="button"
                  data-testid="tc-share-draft-open"
                  disabled={sharing}
                  className="inline-flex items-center gap-1 text-accent-text underline hover:text-text disabled:opacity-50"
                  onClick={() => {
                    setSharing(true);
                    const snap = source ? snapshotRecording(source.session, source.actions, source.checkpoints) : null;
                    void shareDraft(testCase.id, snap).then((ok) => {
                      setSharing(false);
                      if (ok) {
                        const url = sharedCaseLink(target.workspaceId, testCase.id);
                        if (url) openAdminConsole(url);
                      }
                    });
                  }}
                >
                  <ExternalLink size={12} aria-hidden="true" /> {sharing ? 'Sharing…' : 'Share draft and open'}
                </button>
              )}
              {testCase.workspaceId && testCase.status === 'draft' && testCase.dirtyLocal && (
                <>
                  <button
                    type="button"
                    data-testid="tc-save-draft"
                    disabled={sharing}
                    className="text-accent-text underline hover:text-text disabled:opacity-50"
                    onClick={() => {
                      setSharing(true);
                      const snap = source ? snapshotRecording(source.session, source.actions, source.checkpoints) : null;
                      void shareDraft(testCase.id, snap).then((ok) => {
                        setSharing(false);
                        if (ok) notify('Draft saved to the workspace');
                      });
                    }}
                  >
                    {sharing ? 'Saving…' : 'Save to workspace'}
                  </button>
                  <button
                    type="button"
                    data-testid="tc-discard-edits"
                    className="underline hover:text-danger"
                    onClick={() => {
                      void confirmAction({
                        title: 'Discard your edits?',
                        description: 'The workspace version replaces what you changed on this computer.',
                        confirmLabel: 'Discard edits',
                        tone: 'danger',
                      }).then((ok) => (ok ? reloadShared(testCase.id) : false));
                    }}
                  >
                    Discard my edits
                  </button>
                </>
              )}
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

/** One quiet line about shared changes that have not reached the workspace yet. Nothing when all is sent. */
function SyncNote() {
  const workspaceId = useSyncStore((s) => s.workspaceId);
  const phase = useSyncStore((s) => s.phase);
  const pending = useSyncStore((s) => s.pending);
  const problem = useSyncStore((s) => s.problem);
  if (!workspaceId || (pending === 0 && !problem)) return null;
  const text = phase === 'offline'
    ? `You are offline. ${pending} ${pending === 1 ? 'change waits' : 'changes wait'} to be sent to the workspace.`
    : problem ?? `Sending ${pending} ${pending === 1 ? 'change' : 'changes'} to the workspace…`;
  return <p data-testid="sync-status" role="status" className="m-0 px-1 text-[12px] text-muted">{text}</p>;
}

/**
 * Review is a "Test cases" section. Each test case is one card that opens and closes: a one-line
 * header (title, steps, status) and, when open, the summary, steps and sign-off. Advanced fields
 * sit behind "More".
 */
export function ReviewTab() {
  const allTestCases = useTestCaseStore((s) => s.testCases);
  const setActiveTab = useSessionStore((s) => s.setActiveTab);
  const workspaceId = useSyncStore((s) => s.workspaceId);
  // Switching workspace swaps which shared test cases are shown; local ones always show.
  const testCases = allTestCases.filter((t) => !t.workspaceId || t.workspaceId === workspaceId);
  const [bulk, setBulk] = useState(false);
  const canBulk = useFeature('bulkAuthorize');
  // Review is where a test case waits to be authorized. Once authorized it moves to the Test repository.
  const pending = testCases.filter((t) => t.status !== 'approved');
  const authorized = testCases.length - pending.length;

  if (bulk && canBulk) return <BulkReviewPanel testCases={testCases} onClose={() => setBulk(false)} />;

  if (testCases.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className={`${PAGE_TITLE} flex items-center gap-2 px-1`}>
          <ClipboardList size={17} className="text-accent-text" aria-hidden="true" /> Test cases
        </h1>
      <EmptyState
        testId="tc-empty"
        icon={ClipboardList}
        title="No test cases yet"
        hint="Record a journey and press Stop. Its test case appears here for you to review."
        action={{ label: 'Go to Record', onClick: () => setActiveTab('overview') }}
      />
      </div>
    );
  }

  return (
    <section aria-label="Test cases" data-testid="tc-section" className="flex flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h1 className={`${PAGE_TITLE} flex items-center gap-2`}>
          <ClipboardList size={17} className="text-accent-text" aria-hidden="true" /> Test cases
        </h1>
        <div className="flex items-center gap-2">
          {canBulk && pending.some((t) => t.status === 'draft' || t.status === 'submitted') && (
            <Button size="small" data-testid="bulk-open" onClick={() => setBulk(true)}>
              <ListChecks size={13} aria-hidden="true" /> Bulk authorize
            </Button>
          )}
          <Badge mono>{pending.length}</Badge>
        </div>
      </header>
      <SyncNote />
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
