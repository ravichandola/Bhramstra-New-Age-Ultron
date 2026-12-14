import { isWorkspaceFile } from '../../storagePath.ts';
import { McpToolError, type McpToolDefinition } from './types.ts';

const clampLimit = (v: unknown, def = 20) => Math.max(1, Math.min(50, Number(v) || def));
const clampOffset = (v: unknown) => Math.max(0, Number(v) || 0);

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'list_test_cases',
    category: 'test_cases',
    description: 'List test cases in the workspace with optional status and title search.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['draft', 'submitted', 'approved', 'rejected'] },
        text: { type: 'string' },
        cursor: { type: 'number', description: 'Offset for pagination' },
      },
    },
    execute: (args, ctx, deps) =>
      deps.listTestCases(ctx.workspaceId, {
        status: typeof args.status === 'string' ? args.status : undefined,
        text: typeof args.text === 'string' ? args.text : undefined,
        limit: clampLimit(args.limit),
        offset: clampOffset(args.cursor),
      }),
  },
  {
    name: 'get_test_case',
    category: 'test_cases',
    description: 'Get a single test case including objective, preconditions, steps, and approved revision.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string' } },
    },
    execute: (args, ctx, deps) => deps.getTestCase(ctx.workspaceId, String(args.id ?? '')),
  },
  {
    name: 'list_suites',
    category: 'test_cases',
    description: 'List test suites and their member test case IDs.',
    inputSchema: {
      type: 'object',
      properties: { cursor: { type: 'number' } },
    },
    execute: (args, ctx, deps) => deps.listSuites(ctx.workspaceId, { limit: clampLimit(args.limit), offset: clampOffset(args.cursor) }),
  },
  {
    name: 'list_runs',
    category: 'runs',
    description: 'List recent regression suite runs with outcome and pass/fail counts.',
    inputSchema: {
      type: 'object',
      properties: { suite: { type: 'string' }, since: { type: 'string', description: 'ISO 8601 date or time' }, cursor: { type: 'number' } },
    },
    execute: (args, ctx, deps) =>
      deps.listRuns(ctx.workspaceId, {
        suite: typeof args.suite === 'string' ? args.suite : undefined,
        since: typeof args.since === 'string' && !Number.isNaN(Date.parse(args.since)) ? args.since : undefined,
        limit: clampLimit(args.limit),
        offset: clampOffset(args.cursor),
      }),
  },
  {
    name: 'get_run',
    category: 'runs',
    description: 'Get per-test status, duration, and attempts for a regression run.',
    inputSchema: {
      type: 'object',
      required: ['runId'],
      properties: { runId: { type: 'string' } },
    },
    execute: (args, ctx, deps) => deps.getRun(ctx.workspaceId, String(args.runId ?? '')),
  },
  {
    name: 'get_failure',
    category: 'runs',
    description: 'Get failure details (failed step, error, executed steps, healed locators) for a test case in a run.',
    inputSchema: {
      type: 'object',
      required: ['runId', 'testCaseId'],
      properties: { runId: { type: 'string' }, testCaseId: { type: 'string' } },
    },
    execute: async (args, ctx, deps) => {
      const run = (await deps.getRun(ctx.workspaceId, String(args.runId ?? ''))) as { results?: Array<Record<string, unknown>> } | null;
      const tcId = String(args.testCaseId ?? '');
      const match = run?.results?.find((r) => r.testCaseId === tcId) ?? null;
      if (!match) throw new McpToolError('No result for that test case in that run.');
      return match;
    },
  },
  {
    name: 'list_scans',
    category: 'scans',
    description: 'List recent security/quality scans for the workspace.',
    inputSchema: {
      type: 'object',
      properties: { origin: { type: 'string' }, cursor: { type: 'number' } },
    },
    execute: (args, ctx, deps) =>
      deps.listScans(ctx.workspaceId, {
        origin: typeof args.origin === 'string' ? args.origin : undefined,
        limit: clampLimit(args.limit),
        offset: clampOffset(args.cursor),
      }),
  },
  {
    name: 'get_scan',
    category: 'scans',
    description: 'Get summary and issues for a specific scan.',
    inputSchema: {
      type: 'object',
      required: ['scanId'],
      properties: { scanId: { type: 'string' } },
    },
    execute: async (args, ctx, deps) => {
      const scan = (await deps.getScan(ctx.workspaceId, String(args.scanId ?? ''))) as ({ report_path?: string | null } & Record<string, unknown>) | null;
      if (!scan) throw new McpToolError('No such scan.');
      const { report_path: path, ...summary } = scan;
      const issues = path && isWorkspaceFile(path, ctx.workspaceId, 'scans') ? await deps.scanIssues(path) : null;
      return { ...summary, issues: issues?.slice(0, 100) ?? null };
    },
  },
  {
    name: 'list_jira_issues',
    category: 'test_cases',
    description: 'List Jira issue keys linked to failures in this workspace.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number' } },
    },
    execute: (args, ctx, deps) => deps.listJiraIssues(ctx.workspaceId, { limit: clampLimit(args.limit) }),
  },
  {
    name: 'get_failure_screenshot',
    category: 'screenshots',
    description: 'Get a short-lived (5 minute) signed URL for a failure screenshot in this workspace.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: { path: { type: 'string' } },
    },
    execute: async (args, ctx, deps) => {
      const path = String(args.path ?? '');
      if (!isWorkspaceFile(path, ctx.workspaceId, 'runs')) {
        throw new McpToolError('Screenshot path must belong to this workspace.');
      }
      const url = await deps.signedScreenshotUrl(path);
      return { url };
    },
  },
];

export const TOOL_MAP = new Map(MCP_TOOLS.map((t) => [t.name, t]));
