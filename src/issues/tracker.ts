/** The Jira connector as the extension and the Admin Console see it: status, preview, create, comment. */

export interface IssueReportPayload {
  summary: string;
  expected?: string;
  actual?: string;
  steps?: string[];
  environment?: Array<[string, string]>;
  error?: string;
  testCaseUrl?: string;
  testCaseTitle?: string;
  linkedFromIssueKey?: string;
}

export interface IssueStatusResult {
  connectionStatus: 'not_connected' | 'pending' | 'connected' | 'needs_reconnect';
  siteName: string | null;
  projectKey: string | null;
  projectName: string | null;
  issueTypeName: string | null;
  canCreate: boolean;
  attachScreenshot: boolean;
  existingLink: { key: string; url: string } | null;
}

export interface IssuePreviewResult {
  projectKey: string;
  projectName: string | null;
  issueTypeId: string;
  issueTypeName: string | null;
  priority: string | null;
  /** Empty when the issue type has no priority field. */
  priorities: string[];
  attachScreenshot: boolean;
  duplicate: { key: string; url: string; statusCategory: string; statusName: string } | null;
}

export interface IssueCreateResult {
  key: string;
  url: string;
  attachmentWarning: string | null;
}

export interface IssueTracker {
  status(workspaceId: string, fingerprint?: string): Promise<IssueStatusResult>;
  preview(workspaceId: string, fingerprint: string): Promise<IssuePreviewResult>;
  create(
    workspaceId: string,
    input: {
      requestId: string;
      fingerprint: string;
      source: 'bug_report' | 'regression_run';
      report: IssueReportPayload;
      priority?: string;
      screenshotPath?: string | null;
    },
  ): Promise<IssueCreateResult>;
  comment(workspaceId: string, input: { issueKey: string; fingerprint: string; text: string }): Promise<{ ok: true; key: string }>;
}

/** What `supabase.functions.invoke` answers with. */
export interface InvokeResult {
  data: unknown;
  error: { message?: string; context?: unknown } | null;
}

/**
 * The result of a call to the `jira` function. On a non-2xx reply supabase-js only says so; the sentence that
 * tells the person what to do is in the response body, so it is read from there.
 */
export async function jiraReply<T>({ data, error }: InvokeResult): Promise<T> {
  if (!error) return data as T;
  const body = error.context instanceof Response ? ((await error.context.json().catch(() => null)) as { message?: string } | null) : null;
  // supabase-js names this when the request never got a reply, as happens while the function is not deployed.
  if ((error as { name?: string }).name === 'FunctionsFetchError') {
    throw new Error('Could not reach the Jira service. Check your connection; if it keeps happening, Jira is not set up on this server yet.');
  }
  throw new Error(body?.message || error.message || 'Could not reach the Jira connector.');
}

export function createIssueTracker(invoke: (body: Record<string, unknown>) => Promise<InvokeResult>): IssueTracker {
  const call = async <T>(body: Record<string, unknown>) => jiraReply<T>(await invoke(body));
  return {
    status: (workspaceId, fingerprint) => call({ action: 'status', workspaceId, ...(fingerprint ? { fingerprint } : {}) }),
    preview: (workspaceId, fingerprint) => call({ action: 'preview', workspaceId, fingerprint }),
    create: (workspaceId, input) => call({ action: 'create', workspaceId, ...input }),
    comment: (workspaceId, input) => call({ action: 'comment', workspaceId, ...input }),
  };
}
