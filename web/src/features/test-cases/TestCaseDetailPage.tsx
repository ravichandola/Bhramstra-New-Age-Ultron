import { Badge, Button, Card, Note } from '@bhramastra/ui';
import { Maximize2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { libraryBlock, stepFromLibrary } from '../../domain/stepLibrary';
import type { SharedTestCase, SharedTestCaseStep } from '../../domain/testCase';
import { when } from '../../domain/time';
import { canReview as mayReview } from '../../domain/workspace';
import { PageHead } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';
import { branchLabel, blockStepFor, insertStep, validateTestCase, type Place, type TestCaseStep, type ValidationIssue } from '../../shared-kernel/testCases';
import { DraftEditor, type ViewMode } from './DraftEditor';
import { FlowCanvas } from './FlowCanvas';
import { FlowEditor } from './FlowEditor';
import { FlowViewer } from './FlowViewer';
import { useFlowMode } from './flowMode';
import { StepLibrary, type LibraryPick } from './StepLibrary';
import { ReviewDecisionCard } from './ReviewDecisionCard';
import { RevisionDiffCard } from './RevisionDiffCard';
import { useTestCaseDraft } from './useTestCaseDraft';
import { ValidationPanel } from './ValidationPanel';

const STATUS: Record<string, string> = { draft: 'Draft', submitted: 'Waiting for review', approved: 'Approved', rejected: 'Rejected' };

/** One shared test case: Steps/Flow draft editor, validation, and revision review. */
export function TestCaseDetailPage({ workspace, id, flow = false }: ScreenProps & { id: string; flow?: boolean }) {
  const { testCases } = useServices();
  const editor = useTestCaseDraft(workspace.id, id);
  const { loaded, draft, saveState, saveError } = editor;
  const blocksLoad = useLoad(
    async () => {
      try {
        return await testCases.blocks(workspace.id);
      } catch {
        return null; // Unknown, so block references are not reported as missing.
      }
    },
    [workspace.id],
  );
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode | null>(null);
  const [flowMode, setFlowMode] = useFlowMode(id, draft?.steps ?? loaded?.steps ?? []);
  const [libraryAt, setLibraryAt] = useState<Place | null>(null);
  const caseHash = `#/case/${encodeURIComponent(workspace.id)}/${encodeURIComponent(id)}`;

  const validation = useMemo(() => {
    if (!loaded || !draft) return null;
    return validateTestCase(
      {
        id: loaded.id,
        title: draft.title,
        steps: draft.steps as TestCaseStep[],
        dataSets: loaded.dataSets,
        recordingPath: loaded.hasRecording ? 'attached' : undefined,
      },
      { recording: loaded.recording ?? null, blocks: blocksLoad.data ?? undefined },
    );
  }, [loaded, draft, blocksLoad.data]);

  if (editor.loadError) return <Note tone="error" live="assertive">{editor.loadError}</Note>;
  if (editor.loading) return <p className="m-0 text-muted">Loading…</p>;
  if (!loaded) {
    return (
      <Card as="section" data-testid="case-missing">
        <Note>This test case is not in {workspace.name}. It may have been deleted, or it was never shared with the team.</Note>
      </Card>
    );
  }

  const current: SharedTestCase = loaded;
  const isDraft = current.status === 'draft';
  const isSubmitted = current.status === 'submitted';
  const isApproved = current.status === 'approved';

  const focusIssue = (issue: ValidationIssue) => {
    if (issue.target.kind === 'step') {
      setSelectedStepId(issue.target.stepId);
    } else if (issue.target.kind === 'title') {
      document.getElementById('draft-details')?.setAttribute('open', '');
      document.getElementById('draft-title')?.focus();
    }
  };

  const openFlowEditor = () => {
    setView('flow');
    window.location.hash = `${caseHash}/flow`;
  };

  const addFromLibrary = async (picks: LibraryPick[]) => {
    const added: SharedTestCaseStep[] = [];
    for (const pick of picks) {
      const stepId = `tcs-web-${crypto.randomUUID().slice(0, 8)}`;
      if (pick.kind === 'flow') {
        added.push(blockStepFor(pick.block, stepId) as SharedTestCaseStep);
        continue;
      }
      const block = libraryBlock(pick.entry, Date.now());
      const shared = block ? { ...block, id: await testCases.addBlock(workspace.id, block) } : null;
      added.push(stepFromLibrary(pick.entry, shared, stepId));
    }
    // So that the checks know the new blocks.
    await blocksLoad.reload();
    editor.changeSteps((steps) => added.reduce((all, step) => insertStep(all, step, libraryAt!), steps));
  };
  const library = libraryAt && (
    <StepLibrary workspaceId={workspace.id} onAdd={addFromLibrary} onClose={() => setLibraryAt(null)} />
  );

  // The same component serves both addresses, so unsaved edits survive going back and forth.
  if (flow && isDraft && draft) {
    const close = () => { window.location.hash = caseHash; };
    return (
      <>
      {library}
      <FlowEditor
        title={draft.title}
        mode={flowMode}
        onMode={setFlowMode}
        steps={draft.steps}
        recording={loaded.recording ?? null}
        saveState={editor.saveState}
        saveError={saveError}
        dirty={editor.dirty}
        selectedStep={draft.steps.find((s) => s.id === selectedStepId) ?? null}
        onSelect={setSelectedStepId}
        onChangeSteps={editor.changeSteps}
        onChangeStep={editor.changeStep}
        onSave={() => {
          if (!editor.dirty) close();
          else void editor.save().then((saved) => { if (saved !== null) close(); });
        }}
        onClose={close}
        onLibrary={setLibraryAt}
      />
      </>
    );
  }

  if (flow && !isDraft) {
    return (
      <FlowViewer
        title={current.title}
        status={STATUS[current.status] ?? current.status}
        steps={current.steps}
        blocks={blocksLoad.data ?? []}
        mode={flowMode}
        onClose={() => { window.location.hash = caseHash; }}
      />
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={`#/cases/${encodeURIComponent(workspace.id)}`} className="text-[13px] font-medium text-accent-text no-underline hover:underline">
          ← All test cases
        </a>
        {isDraft && (
          <div className="flex items-center gap-2" data-testid="draft-save-status">
            {saveState === 'saving' && <Badge tone="accent">Saving…</Badge>}
            {saveState === 'saved' && <Badge tone="success">Saved</Badge>}
            {saveState === 'failed' && <Badge tone="danger">Save failed</Badge>}
            {saveState === 'conflict' && <Badge tone="warning">Save conflict</Badge>}
          </div>
        )}
      </div>

      <PageHead
        title={isDraft && draft ? draft.title || 'Untitled test case' : current.title}
        lead={`${STATUS[current.status] ?? current.status} · rev ${current.revision ?? 1} · by ${current.author} · updated ${when(current.updatedAt)}`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {isDraft && (
            <>
              <Button data-testid="draft-save-btn" disabled={saveState === 'saving'} onClick={() => void editor.save()}>
                {saveState === 'saving' ? 'Saving…' : 'Save draft'}
              </Button>
              <Button
                variant="primary"
                data-testid="draft-submit-btn"
                disabled={saveState === 'saving' || (validation !== null && !validation.canSubmitForReview)}
                onClick={() => void editor.submitForReview()}
              >
                Submit for review
              </Button>
            </>
          )}
          {isApproved && (
            <Button variant="primary" data-testid="case-edit-revision-btn" onClick={() => void editor.startRevision()}>
              Edit as new revision
            </Button>
          )}
        </div>
      </PageHead>

      {current.publishedSnapshot && isDraft && (
        <Note data-testid="draft-published-note">
          Approved revision {current.publishedSnapshot.revision} stays runnable in suites while you edit this draft.
        </Note>
      )}

      {(isApproved || Boolean(current.publishedSnapshot)) && (
        <Note data-testid="case-run-instructions">
          <strong>Open in extension to run:</strong> Resume this case from the Bhramastra extension’s <strong>Repository</strong> tab (Workspace: <code>{workspace.name}</code> / <code>{workspace.id}</code> · Case: <code>{current.id}</code> · Approved revision {current.publishedSnapshot?.revision ?? current.revision ?? 1}). Credentials stay in your local companion or CI secrets.
        </Note>
      )}

      {isDraft && saveState === 'conflict' && (
        <Note tone="error" live="assertive" data-testid="draft-conflict-banner">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>{saveError ?? 'This draft was updated by someone else. Your edits are still here.'}</span>
            <Button size="small" data-testid="draft-reload-btn" onClick={() => void editor.reloadLatest()}>
              Reload latest
            </Button>
          </span>
        </Note>
      )}

      {saveState === 'failed' && saveError && (
        <Note tone="error" live="assertive" data-testid="draft-save-error">
          {saveError}
        </Note>
      )}

      {isDraft && !current.hasRecording && (
        <Note data-testid="draft-no-recording">
          No recording is attached to this draft. Text-only edits (title, objective, preconditions, step descriptions and expected results) are available; recording-dependent actions require a recording in the extension.
        </Note>
      )}

      {isDraft && validation && (validation.blockers.length > 0 || validation.readiness.length > 0 || validation.warnings.length > 0) && (
        <ValidationPanel validation={validation} onFocusIssue={focusIssue} />
      )}

      {isSubmitted && current.publishedSnapshot && (
        <RevisionDiffCard published={current.publishedSnapshot} current={current} />
      )}

      {library}

      {isSubmitted && mayReview(workspace.role) && <ReviewDecisionCard onDecide={editor.review} />}

      {isDraft && draft ? (
        <DraftEditor
          draft={draft}
          blocks={blocksLoad.data ?? []}
          viewMode={view ?? 'flow'}
          onViewMode={setView}
          flowMode={flowMode}
          onEditFlow={openFlowEditor}
          onLibrary={() => setLibraryAt({ ref: null })}
          selectedStep={draft.steps.find((s) => s.id === selectedStepId) ?? draft.steps[0] ?? null}
          onSelect={setSelectedStepId}
          onChange={editor.change}
          onChangeSteps={editor.changeSteps}
          onChangeStep={editor.changeStep}
        />
      ) : (
        <>
          <div className="flex justify-end">
            <Button variant="primary" size="small" data-testid="view-flow-btn" onClick={openFlowEditor}>
              <Maximize2 size={13} aria-hidden="true" /> Open full screen
            </Button>
          </div>
          <FlowCanvas steps={current.steps} mode={flowMode} />
          {/* The boxes are short; reviewers read the expected results here. */}
          <Card as="section" data-testid="case-steps">
            <details open={isSubmitted}>
              <summary className="cursor-pointer text-[13px] font-semibold">Steps as a list ({current.steps.length})</summary>
              {current.steps.length === 0 && <Note>This test case has no steps.</Note>}
              <ol className="m-0 mt-3 flex list-decimal flex-col gap-2 pl-5">
                {current.steps.map((s, i) => (
                  <li key={s.id ?? i}>
                    {s.branch && <div className="text-[12px] font-semibold text-accent-text">{branchLabel(current.steps, s)}</div>}
                    <b className="font-medium">{s.action}</b>
                    {s.expected && <div className="text-muted">Expected: {s.expected}</div>}
                  </li>
                ))}
              </ol>
            </details>
          </Card>
        </>
      )}
    </>
  );
}
