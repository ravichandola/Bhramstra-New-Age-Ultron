import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleMcpRequest } from '../_shared/mcp/protocol.ts';
import type { McpAuthContext, McpDeps } from '../_shared/mcp/tools/types.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const deps: McpDeps = {
  async authorize(tokenHash, category) {
    const { data, error } = await admin.rpc('mcp_authorize', { p_token_hash: tokenHash, p_tool: category });
    if (error) return { ok: false, status: 500, code: 'db_error', message: error.message };
    const res = data as { ok: boolean; status?: number; code?: string; message?: string; workspaceId?: string; userId?: string; role?: McpAuthContext['role']; allowedTools?: McpAuthContext['allowedTools'] };
    if (!res.ok) return { ok: false, status: res.status ?? 403, code: res.code ?? 'forbidden', message: res.message ?? 'Access denied.' };
    return { ok: true, ctx: { workspaceId: res.workspaceId!, userId: res.userId!, role: res.role!, allowedTools: res.allowedTools ?? [] } };
  },
  async listTestCases(workspaceId, args) {
    const { data, error } = await admin.rpc('mcp_list_test_cases', {
      p_workspace: workspaceId,
      p_status: args.status ?? null,
      p_text: args.text ?? null,
      p_limit: args.limit ?? 20,
      p_offset: args.offset ?? 0,
    });
    if (error) throw new Error(error.message);
    return data;
  },
  async getTestCase(workspaceId, id) {
    const { data, error } = await admin.rpc('mcp_get_test_case', { p_workspace: workspaceId, p_id: id });
    if (error) throw new Error(error.message);
    return data;
  },
  async listSuites(workspaceId, args) {
    const { data, error } = await admin.rpc('mcp_list_suites', { p_workspace: workspaceId, p_limit: args.limit ?? 20, p_offset: args.offset ?? 0 });
    if (error) throw new Error(error.message);
    return data;
  },
  async listRuns(workspaceId, args) {
    const { data, error } = await admin.rpc('mcp_list_runs', { p_workspace: workspaceId, p_suite: args.suite ?? null, p_since: args.since ?? null, p_limit: args.limit ?? 20, p_offset: args.offset ?? 0 });
    if (error) throw new Error(error.message);
    return data;
  },
  async getRun(workspaceId, runId) {
    const { data, error } = await admin.rpc('mcp_get_run', { p_workspace: workspaceId, p_run_id: runId });
    if (error) throw new Error(error.message);
    return data;
  },
  async listScans(workspaceId, args) {
    const { data, error } = await admin.rpc('mcp_list_scans', { p_workspace: workspaceId, p_origin: args.origin ?? null, p_limit: args.limit ?? 20, p_offset: args.offset ?? 0 });
    if (error) throw new Error(error.message);
    return data;
  },
  async getScan(workspaceId, scanId) {
    const { data, error } = await admin.rpc('mcp_get_scan', { p_workspace: workspaceId, p_scan_id: scanId });
    if (error) throw new Error(error.message);
    return data;
  },
  async listJiraIssues(workspaceId, args) {
    const { data, error } = await admin
      .from('jira_issue_links')
      .select('issue_key, issue_url, summary, source, state, created_at')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(args.limit ?? 20);
    if (error) throw new Error(error.message);
    return data ?? [];
  },
  async scanIssues(path) {
    const { data, error } = await admin.storage.from('workspace').download(path);
    if (error || !data) return null;
    const report = JSON.parse(await data.text()) as { issues?: unknown[] };
    return report.issues ?? [];
  },
  async signedScreenshotUrl(path) {
    const { data, error } = await admin.storage.from('workspace').createSignedUrl(path, 300);
    return error || !data ? null : data.signedUrl;
  },
};

// Claude Code and Cursor send no Origin. Add a browser app's address here to allow it.
const allowedOrigins = (Deno.env.get('MCP_ALLOWED_ORIGINS') ?? '').split(',').map((o) => o.trim()).filter(Boolean);

Deno.serve((req) => handleMcpRequest(req, deps, { allowedOrigins }));
