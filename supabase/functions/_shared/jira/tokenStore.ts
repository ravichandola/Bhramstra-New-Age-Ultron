import type { AtlassianApp } from './app.ts';
import { decryptToken, encryptToken } from './crypto.ts';
import { JiraApiError } from './client.ts';

export interface StoredJiraConnection {
  workspace_id: string;
  status: 'pending' | 'connected' | 'needs_reconnect';
  cloud_id: string | null;
  site_url: string | null;
  site_name: string | null;
  account_name: string | null;
  available_sites: Array<{ id: string; url: string; name: string }>;
  access_token_enc: string;
  refresh_token_enc: string;
  expires_at: string;
  token_version: number;
}

export interface TokenStoreDeps {
  tokenKey: string;
  appFor(workspaceId: string): Promise<AtlassianApp>;
  getConnection(workspaceId: string): Promise<StoredJiraConnection | null>;
  saveTokens(
    workspaceId: string,
    expectedVersion: number,
    accessEnc: string | null,
    refreshEnc: string | null,
    expiresAt: string | null,
    status: 'connected' | 'needs_reconnect',
  ): Promise<boolean>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface ValidJiraAuth {
  cloudId: string;
  siteUrl: string;
  siteName: string;
  accessToken: string;
}

const REFRESH_SKEW_MS = 60_000;

/**
 * Manages Atlassian OAuth access & refresh tokens with optimistic version locking
 * so two concurrent requests never overwrite each other's rotated refresh token.
 */
export class JiraTokenStore {
  constructor(private readonly deps: TokenStoreDeps) {}

  async getValidAuth(workspaceId: string): Promise<ValidJiraAuth> {
    const conn = await this.deps.getConnection(workspaceId);
    if (!conn) {
      throw new JiraApiError(400, 'not_connected', 'Jira is not connected for this workspace.');
    }
    if (conn.status === 'pending' || !conn.cloud_id || !conn.site_url) {
      throw new JiraApiError(400, 'pending_site', 'Choose a Jira site on the Connectors page to finish connecting.');
    }
    if (conn.status === 'needs_reconnect') {
      throw new JiraApiError(401, 'needs_reconnect', 'Jira access expired. Ask a workspace admin to reconnect Jira.');
    }

    const nowMs = (this.deps.now ?? Date.now)();
    const expMs = Date.parse(conn.expires_at);
    if (Number.isFinite(expMs) && expMs - nowMs > REFRESH_SKEW_MS) {
      const accessToken = await decryptToken(conn.access_token_enc, this.deps.tokenKey);
      return { cloudId: conn.cloud_id, siteUrl: conn.site_url, siteName: conn.site_name ?? conn.site_url, accessToken };
    }

    return this.refresh(conn);
  }

  private async refresh(conn: StoredJiraConnection): Promise<ValidJiraAuth> {
    const fetchFn = this.deps.fetchImpl ?? fetch;
    const refreshToken = await decryptToken(conn.refresh_token_enc, this.deps.tokenKey);
    const app = await this.deps.appFor(conn.workspace_id);
    const res = await fetchFn('https://auth.atlassian.com/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        client_id: app.clientId,
        client_secret: app.clientSecret,
        refresh_token: refreshToken,
      }),
    });

    if (!res.ok) {
      // Another concurrent request may have already rotated the refresh token.
      const latest = await this.deps.getConnection(conn.workspace_id);
      if (latest && latest.token_version !== conn.token_version && latest.status === 'connected') {
        const accessToken = await decryptToken(latest.access_token_enc, this.deps.tokenKey);
        return { cloudId: latest.cloud_id!, siteUrl: latest.site_url!, siteName: latest.site_name ?? latest.site_url!, accessToken };
      }
      // Only a refused grant ends the connection; an Atlassian outage must not make an admin reconnect.
      if (res.status !== 400 && res.status !== 401 && res.status !== 403) {
        throw new JiraApiError(502, 'atlassian_unavailable', 'Atlassian did not answer. Try again in a moment.');
      }
      await this.deps.saveTokens(conn.workspace_id, conn.token_version, null, null, null, 'needs_reconnect');
      throw new JiraApiError(401, 'needs_reconnect', 'Jira access expired. Ask a workspace admin to reconnect Jira.');
    }

    const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
    const nextAccessEnc = await encryptToken(data.access_token, this.deps.tokenKey);
    const nextRefreshEnc = data.refresh_token ? await encryptToken(data.refresh_token, this.deps.tokenKey) : conn.refresh_token_enc;
    const expiresAt = new Date(((this.deps.now ?? Date.now)()) + (data.expires_in ?? 3600) * 1000).toISOString();

    const won = await this.deps.saveTokens(
      conn.workspace_id,
      conn.token_version,
      nextAccessEnc,
      nextRefreshEnc,
      expiresAt,
      'connected',
    );
    if (!won) {
      const latest = await this.deps.getConnection(conn.workspace_id);
      if (latest && latest.status === 'connected') {
        const accessToken = await decryptToken(latest.access_token_enc, this.deps.tokenKey);
        return { cloudId: latest.cloud_id!, siteUrl: latest.site_url!, siteName: latest.site_name ?? latest.site_url!, accessToken };
      }
    }

    return {
      cloudId: conn.cloud_id!,
      siteUrl: conn.site_url!,
      siteName: conn.site_name ?? conn.site_url!,
      accessToken: data.access_token,
    };
  }
}
