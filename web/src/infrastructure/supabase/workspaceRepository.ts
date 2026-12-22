import type { WorkspaceRepository } from '../../application/ports';
import type { LogEntry } from '../../domain/activity';
import type { Settings, WorkspaceRole } from '../../domain/workspace';
import { check, type ClientProvider } from './client';

const SETTINGS_COLUMNS = 'sign_in_methods, allowed_domains, workspace_creators, approvals_required, allow_self_approval, attach_recording, keep_run_days, keep_recording_days, keep_log_days';

export function supabaseWorkspaceRepository(db: ClientProvider): WorkspaceRepository {
  return {
    async mine() {
      const rows = check(await db().rpc('my_workspaces')) as Array<{ id: string; name: string; role: WorkspaceRole; member_count: number; sign_in_allowed: boolean }>;
      return (rows ?? []).filter((r) => r.sign_in_allowed).map((r) => ({ id: r.id, name: r.name, role: r.role, memberCount: r.member_count }));
    },

    async rename(workspaceId, name) {
      check(await db().from('workspaces').update({ name }).eq('id', workspaceId));
    },

    async remove(workspaceId, confirmName) {
      check(await db().rpc('delete_workspace', { p_workspace: workspaceId, p_confirm_name: confirmName }));
    },

    async settings(workspaceId) {
      return check(
        await db().from('workspace_settings')
          .select(SETTINGS_COLUMNS)
          .eq('workspace_id', workspaceId).single(),
      ) as Settings;
    },

    async saveSettings(workspaceId, patch) {
      return check(
        await db().from('workspace_settings').update(patch).eq('workspace_id', workspaceId)
          .select(SETTINGS_COLUMNS)
          .single(),
      ) as Settings;
    },

    async apiWorkbenchEnabled(workspaceId) {
      const row = check(await db().from('workspace_settings').select('api_workbench').eq('workspace_id', workspaceId).single());
      return row?.api_workbench === true;
    },

    async setApiWorkbenchEnabled(workspaceId, enabled) {
      const row = check(await db().from('workspace_settings').update({ api_workbench: enabled })
        .eq('workspace_id', workspaceId).select('api_workbench').single());
      if (!row) throw new Error('The workspace feature setting could not be saved.');
      return row.api_workbench === true;
    },

    async activity(workspaceId, limit = 200) {
      const rows = check(
        await db().from('activity_log').select('id, kind, message, actor_id, created_at, detail')
          .eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(limit),
      ) as Array<{ id: number; kind: LogEntry['kind']; message: string; actor_id: string | null; created_at: string; detail?: Record<string, unknown> }>;
      return (rows ?? []).map((r) => ({ id: r.id, kind: r.kind, message: r.message, actorId: r.actor_id, createdAt: r.created_at, ...(r.detail ? { detail: r.detail } : {}) }));
    },
  };
}
