import type { ConnectorRepository } from '../../application/ports';
import type {
  ConnectorSettings,
  JiraAppInfo,
  JiraIssueLink,
  JiraIssueTypeOption,
  JiraProjectOption,
  McpTokenInfo,
} from '../../domain/connectors';
import { jiraReply } from '../../shared-kernel/issues';
import { check, type ClientProvider } from './client';

export function supabaseConnectorRepository(db: ClientProvider): ConnectorRepository {
  const invokeJira = async <T>(body: Record<string, unknown>): Promise<T> =>
    jiraReply<T>(await db().functions.invoke('jira', { body }));

  return {
    async settings(workspaceId) {
      return check(await db().rpc('get_connector_settings', { p_workspace: workspaceId })) as ConnectorSettings;
    },

    async saveSettings(workspaceId, patch) {
      return check(await db().rpc('save_connector_settings', { p_workspace: workspaceId, p_patch: patch })) as ConnectorSettings;
    },

    async jiraApp(workspaceId) {
      return invokeJira<JiraAppInfo>({ action: 'app', workspaceId });
    },

    async saveJiraApp(workspaceId, clientId, clientSecret) {
      await invokeJira({ action: 'save_app', workspaceId, clientId, clientSecret });
    },

    async startJiraConnect(workspaceId) {
      const res = await invokeJira<{ url: string }>({ action: 'connect_start', workspaceId });
      return res.url;
    },

    async finishJiraConnect(code, state) {
      await invokeJira({ action: 'connect_finish', code, state });
    },

    async chooseJiraSite(workspaceId, cloudId) {
      await invokeJira({ action: 'choose_site', workspaceId, cloudId });
    },

    async disconnectJira(workspaceId) {
      await invokeJira({ action: 'disconnect', workspaceId });
    },

    async jiraMetadata(workspaceId, projectKey) {
      return invokeJira<{ projects: JiraProjectOption[]; issueTypes: JiraIssueTypeOption[] }>({
        action: 'metadata',
        workspaceId,
        ...(projectKey ? { projectKey } : {}),
      });
    },

    async recentJiraIssues(workspaceId) {
      const rows = check(await db().rpc('list_jira_issue_links', { p_workspace: workspaceId, p_limit: 20 })) as Array<{
        id: string;
        issue_key: string | null;
        issue_url: string | null;
        summary: string;
        source: JiraIssueLink['source'];
        state: JiraIssueLink['state'];
        created_by_name: string | null;
        created_at: string;
      }>;
      return (rows ?? []).map((r) => ({
        id: r.id,
        issueKey: r.issue_key,
        issueUrl: r.issue_url,
        summary: r.summary,
        source: r.source,
        state: r.state,
        createdByName: r.created_by_name,
        createdAt: r.created_at,
      }));
    },

    async listMcpTokens(workspaceId) {
      const rows = check(await db().rpc('list_mcp_tokens', { p_workspace: workspaceId })) as Array<{
        id: string;
        name: string;
        hint: string;
        user_id: string;
        user_name: string;
        created_at: string;
        last_used_at: string | null;
        expires_at: string;
        revoked_at: string | null;
        is_mine: boolean;
      }>;
      return (rows ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        hint: r.hint,
        userId: r.user_id,
        userName: r.user_name,
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at,
        expiresAt: r.expires_at,
        revokedAt: r.revoked_at,
        isMine: r.is_mine,
      }));
    },

    async createMcpToken(workspaceId, name) {
      const rows = check(await db().rpc('create_mcp_token', { p_workspace: workspaceId, p_name: name })) as Array<{
        id: string;
        token: string;
        hint: string;
        expires_at: string;
      }>;
      if (!rows?.[0]) throw new Error('Could not create MCP token.');
      return { id: rows[0].id, token: rows[0].token, hint: rows[0].hint, expiresAt: rows[0].expires_at };
    },

    async revokeMcpToken(workspaceId, id) {
      check(await db().rpc('revoke_mcp_token', { p_workspace: workspaceId, p_id: id }));
    },
  };
}
