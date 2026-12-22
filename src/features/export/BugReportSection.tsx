import { ThemedSelect } from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import { AI_USABLE } from '../../ai/types';
import { collectFailures } from '../../bugreport/failures';
import { bugIssuePayload } from '../../bugreport/issuePayload';
import { buildBugFacts, buildBugReport, bugReportMarkdown, type BugContext } from '../../bugreport/report';
import { selectReplayFor, useReplayStore } from '../../store/useReplayStore';
import { useAiStore } from '../../store/useAiStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { sharedCaseLink } from '../../backend/adminConsole';
import { applyTestData, variableValueRefs, type DetectedVariable } from '../../testdata/plan';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';
import { IssueAction } from '../issues/IssueAction';
import { AiActionButton } from './AiActionButton';
import { ReportDownload } from './ReportDownload';
import { useAiAvailability } from './useAiAvailability';

function browserLabel(): string | undefined {
  const version = typeof navigator === 'undefined' ? undefined : navigator.userAgent.match(/Chrome\/(\d+)/)?.[1];
  return version ? `Chrome ${version}` : undefined;
}

/** Turns a failed checkpoint or replay into a shareable bug report. Steps are rule-built; AI only rewords title/expected/actual. */
export function BugReportSection({ session, actions, checkpoints, variables }: {
  session: RecordingSession;
  /** Recorded actions (with AI step names). Typed values are always replaced here, whatever the export toggle says. */
  actions: readonly ActionItem[];
  checkpoints: readonly CheckpointItem[];
  /** Every detected variable, not just the ones the export toggle keeps. */
  variables: readonly DetectedVariable[];
}) {
  const replay = useReplayStore(selectReplayFor(session.id));
  const failures = useMemo(() => collectFailures(checkpoints, replay), [checkpoints, replay]);
  const [selectedId, setSelectedId] = useState('');
  const failure = failures.find((f) => f.id === selectedId) ?? failures[0];

  const availability = useAiAvailability();
  const draft = useAiStore((s) => (failure ? s.bugDrafts[failure.id] : undefined));
  const generateBugDraft = useAiStore((s) => s.generateBugDraft);
  const clearBugDraft = useAiStore((s) => s.clearBugDraft);
  const sharedCase = useTestCaseStore((s) => s.testCases.find((tc) => tc.sessionId === session.id && tc.workspaceId && tc.remoteUpdatedAt));

  const ctx = useMemo<BugContext | null>(
    () => failure ? {
      failure,
      session,
      actions: applyTestData(actions, variables),
      refs: variableValueRefs(actions, variables),
      browser: browserLabel(),
      date: new Date().toISOString().slice(0, 10),
      ...(sharedCase?.workspaceId
        ? { sharedCase: { title: sharedCase.title || 'Untitled test case', url: sharedCaseLink(sharedCase.workspaceId, sharedCase.id) } }
        : {}),
    } : null,
    [failure, session, actions, variables, sharedCase]
  );

  if (!failure || !ctx) {
    return (
      <p data-testid="bug-report-empty" className="m-0 text-[12px] text-muted">
        No failed checkpoint or replay to report. A bug report appears here when one fails.
      </p>
    );
  }

  const report = buildBugReport(ctx, draft);
  const markdown = bugReportMarkdown(report);

  return (
    <div data-testid="bug-report" className="flex min-w-0 flex-col gap-2">
      {failures.length > 1 ? (
        <div className="flex flex-col gap-1 text-[11px] font-semibold text-muted">
          Failure to report
          <ThemedSelect
            id="bug-failure-select"
            testId="bug-failure-select"
            ariaLabel="Failure to report"
            value={failure.id}
            options={failures.map((f) => ({ value: f.id, label: f.label }))}
            onChange={setSelectedId}
          />
        </div>
      ) : (
        <p data-testid="bug-failure-label" className="m-0 text-[12px] font-medium text-text [overflow-wrap:anywhere]">{failure.label}</p>
      )}
      {AI_USABLE.has(availability) && (
        <>
          <AiActionButton
            task="bug"
            testId="ai-bug-btn"
            idleLabel={draft ? 'Re-word with AI' : 'Improve wording with AI'}
            busyLabel="Writing…"
            onClick={() => void generateBugDraft(failure.id, buildBugFacts(ctx))}
          />
          {draft && (
            <button type="button" onClick={() => clearBugDraft(failure.id)} className="self-start text-[12px] text-muted underline hover:text-text">Use plain wording</button>
          )}
        </>
      )}
      <IssueAction
        source="bug_report"
        failure={{
          kind: 'session',
          origin: session.origin,
          path: session.entryRoute,
          // The rule-written wording, so an AI rewrite does not make this look like another failure.
          expectationOrStep: buildBugFacts(ctx).expectation,
          error: buildBugFacts(ctx).actual,
        }}
        report={bugIssuePayload(report)}
      />
      <ReportDownload
        key={failure.id}
        testIdPrefix="bug-export"
        filenameBase={`bhramastra-bug-${session.id.slice(0, 8)}`}
        formats={[{ extension: 'md', label: 'Bug report (.md)', mimeType: 'text/markdown;charset=utf-8', serialize: () => markdown }]}
      />
    </div>
  );
}
