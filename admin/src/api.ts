import { friendlyRpcError, type WorkspaceRole } from '../../src/backend/workspaces';
import { sb } from './supabase';

/** Every rule is enforced by the database (supabase/migrations); these calls only ask it. */

export type { WorkspaceRole };
export { ROLE_LABEL } from '../../src/backend/workspaces';

export interface AdminWorkspace {
  id: string;
  name: string;
  role: WorkspaceRole;
  memberCount: number;
}

export interface Person {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
  joinedAt: string;
  lastSignInAt: string | null;
  methods: string[];
}

export interface PendingInvite {
  id: string;
  email: string;
  role: WorkspaceRole;
  createdAt: string;
  expiresAt: string;
}

export interface Settings {
  sign_in_methods: string[];
  allowed_domains: string[];
  workspace_creators: 'owner' | 'admins' | 'anyone';
  approvals_required: number;
  allow_self_approval: boolean;
  attach_recording: boolean;
  keep_run_days: number;
  keep_recording_days: number;
  keep_log_days: number;
}

export interface LogEntry {
  id: number;
  kind: 'members' | 'test_cases' | 'rules' | 'sign_in' | 'workspace' | 'suites' | 'runs' | 'retention' | 'scans' | 'settings' | 'ci';
  message: string;
  actorId: string | null;
  createdAt: string;
}

function check<T>({ data, error }: { data: T; error: { message: string; code?: string } | null }): T {
  if (error) throw friendlyRpcError(error);
  return data;
}

export async function myWorkspaces(): Promise<AdminWorkspace[]> {
  const rows = check(await sb().rpc('my_workspaces')) as Array<{ id: string; name: string; role: WorkspaceRole; member_count: number; sign_in_allowed: boolean }>;
  return (rows ?? []).filter((r) => r.sign_in_allowed).map((r) => ({ id: r.id, name: r.name, role: r.role, memberCount: r.member_count }));
}

export async function people(workspaceId: string): Promise<Person[]> {
  const rows = check(await sb().rpc('workspace_people', { p_workspace: workspaceId })) as Array<{
    user_id: string; display_name: string | null; email: string | null; avatar_url: string | null; role: WorkspaceRole;
    joined_at: string; last_sign_in_at: string | null; sign_in_methods: string[];
  }>;
  return (rows ?? []).map((r) => ({
    userId: r.user_id,
    name: r.display_name || r.email || 'Unnamed',
    email: r.email ?? '',
    avatarUrl: r.avatar_url,
    role: r.role,
    joinedAt: r.joined_at,
    lastSignInAt: r.last_sign_in_at,
    methods: r.sign_in_methods ?? [],
  }));
}

export async function pendingInvites(workspaceId: string): Promise<PendingInvite[]> {
  const rows = check(
    await sb().from('invites').select('id, email, role, created_at, expires_at')
      .eq('workspace_id', workspaceId).is('accepted_at', null).is('closed_at', null)
      .order('created_at', { ascending: false }),
  ) as Array<{ id: string; email: string; role: WorkspaceRole; created_at: string; expires_at: string }>;
  return (rows ?? []).map((r) => ({ id: r.id, email: r.email, role: r.role, createdAt: r.created_at, expiresAt: r.expires_at }));
}

/** Creates or renews the invites; returns the ones made (people who are already members are skipped). */
export async function invite(workspaceId: string, emails: string[], role: WorkspaceRole): Promise<PendingInvite[]> {
  const rows = check(await sb().rpc('invite_members', { p_workspace: workspaceId, p_emails: emails, p_role: role })) as Array<{
    id: string; email: string; role: WorkspaceRole; created_at: string; expires_at: string;
  }> | null;
  return (rows ?? []).map((r) => ({ id: r.id, email: r.email, role: r.role, createdAt: r.created_at, expiresAt: r.expires_at }));
}

/** What the send-invites Edge Function did. `off` means emails are not set up (no secret, or the function is not deployed). */
export type EmailResult =
  | { status: 'sent'; sent: string[]; skipped: string[] }
  | { status: 'off'; message: string }
  | { status: 'failed'; message: string };

/** Asks the send-invites Edge Function to email these invites. Never throws: the invites are already saved. */
export async function emailInvites(workspaceId: string, inviteIds: string[]): Promise<EmailResult> {
  if (!inviteIds.length) return { status: 'sent', sent: [], skipped: [] };
  const { data, error } = await sb().functions.invoke('send-invites', { body: { workspaceId, inviteIds } });
  if (error) {
    const response = (error as { context?: unknown }).context;
    if (response instanceof Response) {
      if (response.status === 404) return { status: 'off', message: 'Invite emails are not set up yet.' };
      try {
        const body = (await response.json()) as { message?: unknown };
        if (typeof body.message === 'string') return { status: 'failed', message: body.message };
      } catch {
        // Not JSON.
      }
    }
    return { status: 'failed', message: 'Could not reach the email service.' };
  }
  const body = (data ?? {}) as { status?: string; message?: string; sent?: string[]; skipped?: Array<{ reason: string }> };
  if (body.status === 'not_configured') return { status: 'off', message: body.message ?? 'Invite emails are not set up yet.' };
  if (body.status === 'sent') return { status: 'sent', sent: body.sent ?? [], skipped: (body.skipped ?? []).map((s) => s.reason) };
  return { status: 'failed', message: body.message ?? 'The email service gave an unexpected answer.' };
}

export async function revokeInvite(id: string): Promise<void> {
  check(await sb().rpc('revoke_invite', { p_invite: id }));
}

export async function setRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void> {
  check(await sb().rpc('set_member_role', { p_workspace: workspaceId, p_user: userId, p_role: role }));
}

export async function removeMember(workspaceId: string, userId: string): Promise<void> {
  check(await sb().rpc('remove_member', { p_workspace: workspaceId, p_user: userId }));
}

export async function transferOwnership(workspaceId: string, userId: string): Promise<void> {
  check(await sb().rpc('transfer_ownership', { p_workspace: workspaceId, p_user: userId }));
}

export async function settings(workspaceId: string): Promise<Settings> {
  return check(
    await sb().from('workspace_settings')
      .select('sign_in_methods, allowed_domains, workspace_creators, approvals_required, allow_self_approval, attach_recording, keep_run_days, keep_recording_days, keep_log_days')
      .eq('workspace_id', workspaceId).single(),
  ) as Settings;
}

export async function saveSettings(workspaceId: string, patch: Partial<Settings>): Promise<Settings> {
  return check(
    await sb().from('workspace_settings').update(patch).eq('workspace_id', workspaceId)
      .select('sign_in_methods, allowed_domains, workspace_creators, approvals_required, allow_self_approval, attach_recording, keep_run_days, keep_recording_days, keep_log_days')
      .single(),
  ) as Settings;
}

export async function renameWorkspace(workspaceId: string, name: string): Promise<void> {
  check(await sb().from('workspaces').update({ name }).eq('id', workspaceId));
}

export async function deleteWorkspace(workspaceId: string, confirmName: string): Promise<void> {
  check(await sb().rpc('delete_workspace', { p_workspace: workspaceId, p_confirm_name: confirmName }));
}

export async function activity(workspaceId: string, limit = 200): Promise<LogEntry[]> {
  const rows = check(
    await sb().from('activity_log').select('id, kind, message, actor_id, created_at')
      .eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(limit),
  ) as Array<{ id: number; kind: LogEntry['kind']; message: string; actor_id: string | null; created_at: string }>;
  return (rows ?? []).map((r) => ({ id: r.id, kind: r.kind, message: r.message, actorId: r.actor_id, createdAt: r.created_at }));
}

export interface WaitingCase {
  id: string;
  title: string;
  author: string;
  submittedAt: string | null;
  approvals: number;
  approvalsNeeded: number;
}

/** Test cases submitted and not yet decided, oldest first, so the longest wait is on top. */
export async function waitingForReview(workspaceId: string): Promise<WaitingCase[]> {
  const rows = check(
    await sb().from('test_cases').select('id, title, author_name, submitted_at, approvals, approvals_needed')
      .eq('workspace_id', workspaceId).eq('status', 'submitted').is('deleted_at', null)
      .order('submitted_at', { ascending: true }).limit(200),
  ) as Array<{ id: string; title: string; author_name: string | null; submitted_at: string | null; approvals: unknown[] | null; approvals_needed: number }>;
  return (rows ?? []).map((r) => ({
    id: r.id,
    title: r.title || 'Untitled test case',
    author: r.author_name ?? 'Someone',
    submittedAt: r.submitted_at,
    approvals: r.approvals?.length ?? 0,
    approvalsNeeded: r.approvals_needed,
  }));
}

export interface RunFailure {
  title: string;
  error: string | null;
  screenshots: string[];
}

export interface TeamRun {
  id: string;
  suite: string;
  startedAt: string;
  outcome: 'completed' | 'stopped' | 'error';
  passed: number;
  failed: number;
  flaky: number;
  total: number;
  ranBy: string | null;
  failures: RunFailure[];
}

/** The newest regression runs shared with the workspace, with failed tests and their screenshot files. */
export async function regressionRuns(workspaceId: string, limit = 50): Promise<TeamRun[]> {
  const [runs, suites] = await Promise.all([
    sb().from('regression_runs').select('id, suite_id, started_at, outcome, summary, results, created_by')
      .eq('workspace_id', workspaceId).is('deleted_at', null).order('started_at', { ascending: false }).limit(limit),
    sb().from('suites').select('id, name').eq('workspace_id', workspaceId),
  ]);
  const rows = check(runs) as Array<{
    id: string; suite_id: string; started_at: string; outcome: TeamRun['outcome']; created_by: string | null;
    summary: { total?: number; passed?: number; failed?: number; flaky?: number } | null;
    results: Array<{ title: string; status: string; error?: string; artifacts?: Array<{ kind: string; remotePath?: string }> }> | null;
  }>;
  const names = new Map(((check(suites) ?? []) as Array<{ id: string; name: string }>).map((x) => [x.id, x.name]));
  return (rows ?? []).map((r) => ({
    id: r.id,
    suite: names.get(r.suite_id) ?? 'Suite not shared',
    startedAt: r.started_at,
    outcome: r.outcome,
    passed: r.summary?.passed ?? 0,
    failed: r.summary?.failed ?? 0,
    flaky: r.summary?.flaky ?? 0,
    total: r.summary?.total ?? 0,
    ranBy: r.created_by,
    failures: (r.results ?? []).filter((x) => x.status === 'failed').map((x) => ({
      title: x.title,
      error: x.error ?? null,
      screenshots: (x.artifacts ?? []).filter((a) => a.kind === 'screenshot' && a.remotePath).map((a) => a.remotePath!),
    })),
  }));
}

/** A link to a private file that works for five minutes. */
export async function fileLink(path: string): Promise<string> {
  const { data, error } = await sb().storage.from('workspace').createSignedUrl(path, 300);
  if (error || !data) throw new Error('Could not open the file. It may have been removed by the retention rules.');
  return data.signedUrl;
}

export interface TeamScan {
  id: string;
  origin: string;
  target: string;
  mode: 'quick' | 'deep';
  status: string;
  finishedAt: string | null;
  issues: number;
  failedChecks: number;
  passedChecks: number;
  htmlPath: string | null;
  sharedBy: string | null;
}

/** Scans the team shared from the extension, newest first. */
export async function scanReports(workspaceId: string, limit = 50): Promise<TeamScan[]> {
  const rows = check(
    await sb().from('scan_reports').select('id, origin, target, mode, status, finished_at, started_at, issue_count, summary, report_html_path, created_by')
      .eq('workspace_id', workspaceId).is('deleted_at', null).order('started_at', { ascending: false }).limit(limit),
  ) as Array<{
    id: string; origin: string; target: string; mode: TeamScan['mode']; status: string; finished_at: string | null; started_at: string;
    issue_count: number | null; summary: { failedChecks?: number; passedChecks?: number } | null; report_html_path: string | null; created_by: string | null;
  }>;
  return (rows ?? []).map((r) => ({
    id: r.id,
    origin: r.origin,
    target: r.target,
    mode: r.mode,
    status: r.status,
    finishedAt: r.finished_at ?? r.started_at,
    issues: r.issue_count ?? 0,
    failedChecks: r.summary?.failedChecks ?? 0,
    passedChecks: r.summary?.passedChecks ?? 0,
    htmlPath: r.report_html_path,
    sharedBy: r.created_by,
  }));
}

/** The text of a stored file (a scan's HTML report). It is shown in a sandboxed frame, so nothing in it can run. */
export async function fileText(path: string): Promise<string> {
  const { data, error } = await sb().storage.from('workspace').download(path);
  if (error || !data) throw new Error('Could not open the report. It may have been removed by the retention rules.');
  return data.text();
}

export interface SharedTestCase {
  id: string;
  title: string;
  status: string;
  author: string;
  updatedAt: string | null;
  steps: Array<{ action: string; expected: string }>;
}

/** One shared test case, for links from exported bug reports. Null when it was deleted or never shared here. */
export async function sharedTestCase(workspaceId: string, id: string): Promise<SharedTestCase | null> {
  const rows = check(
    await sb().from('test_cases').select('id, title, status, author_name, updated_at, steps')
      .eq('workspace_id', workspaceId).eq('id', id).is('deleted_at', null).limit(1),
  ) as Array<{ id: string; title: string; status: string; author_name: string | null; updated_at: string | null; steps: unknown }>;
  const r = rows?.[0];
  if (!r) return null;
  const steps = Array.isArray(r.steps)
    ? (r.steps as Array<{ action?: unknown; expected?: unknown }>).map((s) => ({ action: String(s.action ?? ''), expected: String(s.expected ?? '') }))
    : [];
  return { id: r.id, title: r.title || 'Untitled test case', status: r.status, author: r.author_name ?? 'Someone', updatedAt: r.updated_at, steps };
}

/** "12 min ago", "Yesterday", "8 Dec". */
export function when(iso: string | null, now = Date.now()): string {
  if (!iso) return 'Never';
  const t = new Date(iso).getTime();
  const mins = Math.round((now - t) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return 'Yesterday';
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** "Tomorrow", "In 6 days", "Expired". */
export function until(iso: string, now = Date.now()): { text: string; soon: boolean } {
  const days = Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
  if (days <= 0) return { text: 'Expired', soon: true };
  if (days === 1) return { text: 'Tomorrow', soon: true };
  return { text: `In ${days} days`, soon: false };
}

export interface TeamMetric {
  page: string;
  metric: 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB';
  samples: number;
  p75: number;
  goodShare: number;
  testCases: number;
}

/** The 75th percentile of each Web Vital per page, from the recordings of shared test cases. */
export async function teamMetrics(workspaceId: string, days = 30): Promise<TeamMetric[]> {
  const rows = check(await sb().rpc('team_metrics', { p_workspace: workspaceId, p_days: days })) as Array<{
    page: string; metric: TeamMetric['metric']; samples: number; p75: number; good_share: number; test_cases: number;
  }> | null;
  return (rows ?? []).map((r) => ({ page: r.page, metric: r.metric, samples: r.samples, p75: r.p75, goodShare: r.good_share, testCases: r.test_cases }));
}

export interface CiToken {
  id: string;
  name: string;
  hint: string;
  createdBy: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export async function ciTokens(workspaceId: string): Promise<CiToken[]> {
  const rows = check(await sb().rpc('list_ci_tokens', { p_workspace: workspaceId })) as Array<{
    id: string; name: string; hint: string; created_by_name: string | null; created_at: string; last_used_at: string | null; revoked_at: string | null;
  }> | null;
  return (rows ?? []).map((r) => ({
    id: r.id, name: r.name, hint: r.hint, createdBy: r.created_by_name, createdAt: r.created_at, lastUsedAt: r.last_used_at, revokedAt: r.revoked_at,
  }));
}

/** Creates a CI token. The token is returned once; only its hash is kept. */
export async function createCiToken(workspaceId: string, name: string): Promise<{ id: string; token: string }> {
  const rows = check(await sb().rpc('create_ci_token', { p_workspace: workspaceId, p_name: name })) as Array<{ id: string; token: string }> | null;
  if (!rows?.[0]) throw new Error('Could not create the token. Try again.');
  return rows[0];
}

export async function revokeCiToken(workspaceId: string, id: string): Promise<void> {
  check(await sb().rpc('revoke_ci_token', { p_workspace: workspaceId, p_id: id }));
}
