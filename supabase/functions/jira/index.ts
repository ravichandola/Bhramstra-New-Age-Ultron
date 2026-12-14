import { createClient } from 'npm:@supabase/supabase-js@2';
import { AtlassianApps } from '../_shared/jira/app.ts';
import { createFetchJiraClient, JiraApiError } from '../_shared/jira/client.ts';
import { JiraIssueService, type ConnectorSettingsRecord, type WorkspaceRole } from '../_shared/jira/issueService.ts';
import { finishJiraConnect, startJiraConnect, type OAuthDeps } from '../_shared/jira/oauth.ts';
import { JiraTokenStore, type StoredJiraConnection } from '../_shared/jira/tokenStore.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...CORS } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ status: 405, code: 'method_not_allowed', message: 'Use POST.' }, 405);

  const clientId = Deno.env.get('ATLASSIAN_CLIENT_ID');
  const clientSecret = Deno.env.get('ATLASSIAN_CLIENT_SECRET');
  const tokenKey = Deno.env.get('CONNECTOR_TOKEN_KEY');
  const adminConsoleUrl = Deno.env.get('ADMIN_CONSOLE_URL');
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  if (!tokenKey || !adminConsoleUrl) {
    return json({ status: 503, code: 'not_configured', message: 'Jira is not set up on this server.' }, 503);
  }

  const authorization = req.headers.get('authorization') ?? '';
  const token = authorization.replace(/^Bearer\s+/i, '');
  if (!token) return json({ status: 401, code: 'unauthorized', message: 'Sign in first.' }, 401);

  const userDb = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const adminDb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data: userRes, error: userErr } = await userDb.auth.getUser(token);
  if (userErr || !userRes.user) return json({ status: 401, code: 'unauthorized', message: 'Your sign-in expired. Sign in again.' }, 401);

  const caller = userRes.user;
  const meta = (caller.user_metadata ?? {}) as Record<string, unknown>;
  const callerName = String(meta.full_name || meta.name || caller.email || 'Someone');

  const jira = createFetchJiraClient();
  const getCallerRole = async (workspaceId: string, userId: string) => {
    const { data, error } = await adminDb.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data?.role as WorkspaceRole | undefined) ?? null;
  };

  const assertAdmin = async (workspaceId: string, userId: string) => {
    const role = await getCallerRole(workspaceId, userId);
    if (role !== 'owner' && role !== 'admin') throw new JiraApiError(403, 'admin_required', 'Only workspace owners and admins can connect Jira.');
  };
  const apps = new AtlassianApps({
    tokenKey,
    serverApp: clientId && clientSecret ? { clientId, clientSecret } : null,
    async getStored(workspaceId) {
      const { data, error } = await adminDb.rpc('jira_get_app', { p_workspace: workspaceId });
      if (error) throw new Error(error.message);
      return ((data as Array<{ client_id: string; client_secret_enc: string }> | null)?.[0]) ?? null;
    },
    async save(workspaceId, userId, id, secretEnc) {
      const { error } = await adminDb.rpc('jira_save_app', { p_workspace: workspaceId, p_user: userId, p_client_id: id, p_client_secret_enc: secretEnc });
      if (error) throw new Error(error.message);
    },
    assertAdmin,
  });

  const oauthDeps: OAuthDeps = {
    appFor: (workspaceId) => apps.resolve(workspaceId),
    tokenKey,
    adminConsoleUrl,
    callbackUrl: `${supabaseUrl.replace(/\/$/, '')}/functions/v1/jira-callback`,
    async createState(workspaceId, userId, stateHash) {
      const { error } = await adminDb.rpc('jira_create_oauth_state', { p_workspace: workspaceId, p_user: userId, p_state_hash: stateHash });
      if (error) throw new Error(error.message);
    },
    async consumeState(stateHash) {
      const { data, error } = await adminDb.rpc('jira_consume_oauth_state', { p_state_hash: stateHash });
      if (error) throw new Error(error.message);
      return ((data as Array<{ workspace_id: string; user_id: string }> | null)?.[0]) ?? null;
    },
    async saveConnection(input) {
      const { error } = await adminDb.rpc('jira_save_connection', {
        p_workspace: input.workspaceId,
        p_user: input.userId,
        p_status: input.status,
        p_cloud_id: input.cloudId,
        p_site_url: input.siteUrl,
        p_site_name: input.siteName,
        p_account_name: input.accountName,
        p_available_sites: input.availableSites,
        p_access_enc: input.accessEnc,
        p_refresh_enc: input.refreshEnc,
        p_expires_at: input.expiresAt,
      });
      if (error) throw new Error(error.message);
    },
    assertAdmin,
    accountName: (cloudId, accessToken) => jira.getMyName(cloudId, accessToken),
  };

  const tokenStore = new JiraTokenStore({
    tokenKey,
    appFor: (workspaceId) => apps.resolve(workspaceId),
    async getConnection(workspaceId) {
      const { data, error } = await adminDb.rpc('jira_get_connection', { p_workspace: workspaceId });
      if (error) throw new Error(error.message);
      return ((data as StoredJiraConnection[] | null)?.[0]) ?? null;
    },
    async saveTokens(workspaceId, expectedVersion, accessEnc, refreshEnc, expiresAt, status) {
      const { data, error } = await adminDb.rpc('jira_save_tokens', {
        p_workspace: workspaceId,
        p_expected_version: expectedVersion,
        p_access_enc: accessEnc,
        p_refresh_enc: refreshEnc,
        p_expires_at: expiresAt,
        p_status: status,
      });
      if (error) throw new Error(error.message);
      return Boolean(data);
    },
  });

  const service = new JiraIssueService({
    jira,
    tokens: tokenStore,
    getCallerRole,
    async getSettings(workspaceId) {
      const { data, error } = await userDb.rpc('get_connector_settings', { p_workspace: workspaceId });
      if (error) throw new Error(error.message);
      return data as ConnectorSettingsRecord;
    },
    async chooseSite(workspaceId, cloudId, siteUrl, siteName) {
      const { error } = await adminDb.rpc('jira_choose_site', { p_workspace: workspaceId, p_cloud_id: cloudId, p_site_url: siteUrl, p_site_name: siteName });
      if (error) throw new Error(error.message);
    },
    async disconnect(workspaceId, userId) {
      const { error } = await adminDb.rpc('jira_disconnect', { p_workspace: workspaceId, p_user: userId });
      if (error) throw new Error(error.message);
    },
    async findByFingerprint(workspaceId, fingerprint) {
      const { data, error } = await adminDb.rpc('jira_find_by_fingerprint', { p_workspace: workspaceId, p_fingerprint: fingerprint });
      if (error) throw new Error(error.message);
      return ((data as Array<{ issue_key: string; issue_url: string; state: string }> | null)?.[0]) ?? null;
    },
    async reserveRequest(input) {
      const { data, error } = await adminDb.rpc('jira_reserve_request', {
        p_workspace: input.workspaceId,
        p_request_id: input.requestId,
        p_fingerprint: input.fingerprint,
        p_summary: input.summary,
        p_source: input.source,
        p_user: input.userId,
        p_user_name: input.userName,
      });
      if (error?.message.includes('hourly limit')) throw new JiraApiError(429, 'rate_limited', error.message);
      if (error) throw new Error(error.message);
      return (data as Array<{ already_existed: boolean; state: string; issue_key: string | null; issue_url: string | null }>)[0]!;
    },
    async saveLink(input) {
      const { error } = await adminDb.rpc('jira_save_link', {
        p_workspace: input.workspaceId,
        p_request_id: input.requestId,
        p_state: input.state,
        p_issue_key: input.issueKey,
        p_issue_url: input.issueUrl,
        p_user: input.userId,
      });
      if (error) throw new Error(error.message);
    },
    async releaseRequest(workspaceId, requestId) {
      const { error } = await adminDb.rpc('jira_release_request', { p_workspace: workspaceId, p_request_id: requestId });
      if (error) throw new Error(error.message);
    },
    async downloadScreenshot(_workspaceId, path) {
      const { data, error } = await userDb.storage.from('workspace').download(path);
      if (error || !data) return null;
      const bytes = new Uint8Array(await data.arrayBuffer());
      const filename = path.split('/').pop() || 'failure.png';
      return { bytes, contentType: data.type || 'image/png', filename };
    },
    startConnect: (workspaceId, userId) => startJiraConnect(oauthDeps, workspaceId, userId),
  });

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action ?? '');
    const workspaceId = String(body.workspaceId ?? '');
    // The workspace of this one comes from the OAuth state, not from the request.
    if (action === 'connect_finish') {
      return json(await finishJiraConnect(oauthDeps, caller.id, String(body.code ?? ''), String(body.state ?? '')));
    }
    if (!workspaceId) return json({ status: 400, code: 'missing_workspace', message: 'Missing workspaceId.' }, 400);

    switch (action) {
      case 'app':
        return json({ ...(await apps.info(workspaceId, caller.id)), callbackUrl: oauthDeps.callbackUrl });
      case 'save_app':
        return json(await apps.save(workspaceId, caller.id, String(body.clientId ?? ''), String(body.clientSecret ?? '')));
      case 'status':
        return json(await service.status(workspaceId, caller.id, typeof body.fingerprint === 'string' ? body.fingerprint : undefined));
      case 'connect_start':
        return json(await service.connectStart(workspaceId, caller.id));
      case 'choose_site':
        return json(await service.chooseSite(workspaceId, caller.id, String(body.cloudId ?? '')));
      case 'metadata':
        return json(await service.metadata(workspaceId, caller.id, typeof body.projectKey === 'string' ? body.projectKey : undefined));
      case 'disconnect':
        return json(await service.disconnect(workspaceId, caller.id));
      case 'preview':
        return json(await service.preview(workspaceId, caller.id, String(body.fingerprint ?? '')));
      case 'create':
        return json(await service.create(workspaceId, caller.id, callerName, body as Parameters<JiraIssueService['create']>[3]));
      case 'comment':
        return json(await service.comment(workspaceId, caller.id, callerName, body as Parameters<JiraIssueService['comment']>[3]));
      default:
        return json({ status: 400, code: 'unknown_action', message: 'Unknown Jira action.' }, 400);
    }
  } catch (err) {
    if (err instanceof JiraApiError) {
      return json({ status: err.status, code: err.code, message: err.message }, err.status);
    }
    console.error('jira failed', err);
    return json({ status: 500, code: 'internal_error', message: 'Something went wrong on the server. Try again.' }, 500);
  }
});
