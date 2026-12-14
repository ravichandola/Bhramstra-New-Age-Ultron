export type McpToolCategory = 'test_cases' | 'runs' | 'scans' | 'screenshots';

export interface McpAuthContext {
  workspaceId: string;
  userId: string;
  role: 'owner' | 'admin' | 'reviewer' | 'tester';
  allowedTools: McpToolCategory[];
}

export interface McpDeps {
  authorize(tokenHash: string, category: McpToolCategory | null): Promise<
    | { ok: true; ctx: McpAuthContext }
    | { ok: false; status: number; code: string; message: string }
  >;
  listTestCases(workspaceId: string, args: { status?: string; text?: string; limit?: number; offset?: number }): Promise<unknown>;
  getTestCase(workspaceId: string, id: string): Promise<unknown>;
  listSuites(workspaceId: string, args: { limit?: number; offset?: number }): Promise<unknown>;
  listRuns(workspaceId: string, args: { suite?: string; since?: string; limit?: number; offset?: number }): Promise<unknown>;
  getRun(workspaceId: string, runId: string): Promise<unknown>;
  listScans(workspaceId: string, args: { origin?: string; limit?: number; offset?: number }): Promise<unknown>;
  getScan(workspaceId: string, scanId: string): Promise<unknown>;
  listJiraIssues(workspaceId: string, args: { limit?: number }): Promise<unknown>;
  /** The issues in a scan's report file, or null when the file is gone. */
  scanIssues(path: string): Promise<unknown[] | null>;
  signedScreenshotUrl(path: string): Promise<string | null>;
}

export interface McpToolDefinition {
  name: string;
  category: McpToolCategory;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: McpAuthContext, deps: McpDeps): Promise<unknown>;
}

/** A failure whose message is safe to show to the AI tool. */
export class McpToolError extends Error {}
