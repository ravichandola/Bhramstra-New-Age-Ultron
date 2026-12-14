import type { AtlassianApp } from './app.ts';
import { encryptToken, sha256Hex } from './crypto.ts';
import { JiraApiError } from './client.ts';

export const ATLASSIAN_SCOPES = 'read:jira-work write:jira-work read:jira-user offline_access';

export interface OAuthDeps {
  appFor(workspaceId: string): Promise<AtlassianApp>;
  callbackUrl: string;
  adminConsoleUrl: string;
  tokenKey: string;
  createState(workspaceId: string, userId: string, stateHash: string): Promise<void>;
  consumeState(stateHash: string): Promise<{ workspace_id: string; user_id: string } | null>;
  saveConnection(input: {
    workspaceId: string;
    userId: string;
    status: 'pending' | 'connected';
    cloudId: string | null;
    siteUrl: string | null;
    siteName: string | null;
    accountName: string | null;
    availableSites: Array<{ id: string; url: string; name: string }>;
    accessEnc: string;
    refreshEnc: string;
    expiresAt: string;
  }): Promise<void>;
  assertAdmin(workspaceId: string, userId: string): Promise<void>;
  accountName(cloudId: string, accessToken: string): Promise<string | null>;
  fetchImpl?: typeof fetch;
}

export async function startJiraConnect(deps: OAuthDeps, workspaceId: string, userId: string): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const rawState = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const app = await deps.appFor(workspaceId);
  await deps.createState(workspaceId, userId, await sha256Hex(rawState));

  const url = new URL('https://auth.atlassian.com/authorize');
  url.searchParams.set('audience', 'api.atlassian.com');
  url.searchParams.set('client_id', app.clientId);
  url.searchParams.set('scope', ATLASSIAN_SCOPES);
  url.searchParams.set('redirect_uri', deps.callbackUrl);
  url.searchParams.set('state', rawState);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

/**
 * Atlassian's redirect carries no Bhramastra session, so nothing is exchanged here. The Admin Console sends the
 * code and state back with the signed-in person's session, which stops one person's consent being attached to a
 * workspace somebody else started the connection for.
 */
export function callbackRedirect(adminConsoleUrl: string, code: string | null, state: string | null): string {
  const base = `${adminConsoleUrl.replace(/\/$/, '')}/#/connectors`;
  if (!code || !state) return `${base}?jira=error`;
  return `${base}?${new URLSearchParams({ jira_code: code, jira_state: state })}`;
}

export async function finishJiraConnect(deps: OAuthDeps, userId: string, code: string, state: string): Promise<{ status: 'pending' | 'connected' }> {
  const consumed = await deps.consumeState(await sha256Hex(state));
  if (!consumed) throw new JiraApiError(400, 'expired_state', 'That Jira sign-in expired. Press Connect Jira again.');
  if (consumed.user_id !== userId) {
    throw new JiraApiError(403, 'state_mismatch', 'This Jira sign-in was started by someone else. Press Connect Jira yourself.');
  }
  await deps.assertAdmin(consumed.workspace_id, userId);

  const fetchFn = deps.fetchImpl ?? fetch;
  const app = await deps.appFor(consumed.workspace_id);
  const tokenRes = await fetchFn('https://auth.atlassian.com/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      redirect_uri: deps.callbackUrl,
    }),
  });
  if (!tokenRes.ok) throw new JiraApiError(400, 'token_exchange_failed', 'Atlassian refused the sign-in. Press Connect Jira again.');
  const tokens = (await tokenRes.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  if (!tokens.refresh_token) {
    throw new JiraApiError(400, 'missing_refresh_token', 'Atlassian did not return a refresh token. Ensure offline_access is granted.');
  }

  const sitesRes = await fetchFn('https://api.atlassian.com/oauth/token/accessible-resources', {
    headers: { authorization: `Bearer ${tokens.access_token}`, accept: 'application/json' },
  });
  const sites = sitesRes.ok ? ((await sitesRes.json()) as Array<{ id: string; url: string; name: string }>) : [];
  if (sites.length === 0) throw new JiraApiError(400, 'no_site', 'This Atlassian account has no Jira site to connect.');

  const single = sites.length === 1 ? sites[0]! : null;
  const accountName = await deps.accountName(sites[0]!.id, tokens.access_token).catch(() => null);
  const status = single ? 'connected' : 'pending';
  await deps.saveConnection({
    workspaceId: consumed.workspace_id,
    userId: consumed.user_id,
    status,
    cloudId: single?.id ?? null,
    siteUrl: single?.url ?? null,
    siteName: single?.name ?? null,
    accountName,
    availableSites: sites.map((s) => ({ id: s.id, url: s.url, name: s.name })),
    accessEnc: await encryptToken(tokens.access_token, deps.tokenKey),
    refreshEnc: await encryptToken(tokens.refresh_token, deps.tokenKey),
    expiresAt: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000).toISOString(),
  });
  return { status };
}
