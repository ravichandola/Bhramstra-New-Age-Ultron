/**
 * API suites in the workspace: the suite (no secrets) and a summary of each run (no response bodies). Does
 * nothing when signed out or without a workspace.
 */
import type { ApiRun, ApiSuite } from '../apiRun/types';
import { shareTarget } from './shareTarget';
import { supabaseSyncClient } from './syncClient';

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String((cause as { message?: string })?.message ?? cause));

export async function shareSuite(suite: ApiSuite): Promise<string> {
  const target = shareTarget();
  if (!target) return 'Sign in and open a workspace to share this suite.';
  try {
    await supabaseSyncClient().rpc('save_api_suite', { p_workspace: target.workspaceId, p_id: suite.id, p_name: suite.name, p_suite: suite });
    return `Shared with ${target.workspaceName}.`;
  } catch (cause) {
    return `Could not share: ${message(cause)}`;
  }
}

export async function teamSuites(): Promise<ApiSuite[]> {
  const target = shareTarget();
  if (!target) return [];
  const rows = (await supabaseSyncClient().rpc('api_suites', { p_workspace: target.workspaceId })) as { suite: ApiSuite }[] | null;
  return (rows ?? []).map((r) => r.suite);
}

/** Only for a suite the team already has; a run of a private suite is nobody else's business. */
export async function publishRun(suite: ApiSuite, run: ApiRun): Promise<void> {
  const target = shareTarget();
  if (!target) return;
  const results = run.results.map((r) => ({ title: r.title, verdict: r.verdict, status: r.status ?? null, ms: r.ms ?? null }));
  try {
    await supabaseSyncClient().rpc('record_api_run', { p_workspace: target.workspaceId, p_suite_id: suite.id, p_results: results });
  } catch {
    // The run is kept here either way.
  }
}
