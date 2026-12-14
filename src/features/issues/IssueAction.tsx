import { adminConsoleUrl, openAdminConsole } from '../../backend/adminConsole';
import { supabaseJiraTracker } from '../../backend/issueTracker';
import type { FailureIdentity } from '../../bugreport/issuePayload';
import type { IssueReportPayload } from '../../issues/tracker';
import { useSyncStore } from '../../store/useSyncStore';
import { IssuePanel } from './IssuePanel';

/** The Jira button in the side panel. Nothing shows when signed out or working only on this computer. */
export function IssueAction(props: {
  failure: FailureIdentity;
  source: 'bug_report' | 'regression_run';
  report: IssueReportPayload;
  screenshotPath?: (workspaceId: string) => string | null;
}) {
  const offline = useSyncStore((s) => s.phase === 'offline');
  const target = useSyncStore((s) => s.target);
  if (!target) return null;
  const base = adminConsoleUrl();
  return (
    <IssuePanel
      tracker={supabaseJiraTracker}
      workspaceId={target.workspaceId}
      failure={props.failure}
      source={props.source}
      report={props.report}
      screenshotPath={props.screenshotPath?.(target.workspaceId) ?? null}
      isAdmin={target.role === 'owner' || target.role === 'admin'}
      offline={offline}
      onConnect={base ? () => openAdminConsole(`${base.replace(/\/$/, '')}/#/connectors`) : undefined}
    />
  );
}
