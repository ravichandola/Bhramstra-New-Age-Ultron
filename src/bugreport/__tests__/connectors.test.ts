import { describe, expect, it, vi } from 'vitest';
import { AtlassianApps } from '../../../supabase/functions/_shared/jira/app';
import { buildJiraAdf, buildJiraSummary } from '../../../supabase/functions/_shared/jira/adf';
import { JiraApiError, type JiraHttpClient } from '../../../supabase/functions/_shared/jira/client';
import { encryptToken } from '../../../supabase/functions/_shared/jira/crypto';
import { JiraIssueService, type ConnectorSettingsRecord } from '../../../supabase/functions/_shared/jira/issueService';
import { JiraTokenStore, type StoredJiraConnection } from '../../../supabase/functions/_shared/jira/tokenStore';
import { callbackRedirect, finishJiraConnect } from '../../../supabase/functions/_shared/jira/oauth';
import { isWorkspaceFile } from '../../../supabase/functions/_shared/storagePath';
import { createIssueTracker } from '../../issues/tracker';
import { handleMcpRequest } from '../../../supabase/functions/_shared/mcp/protocol';
import type { McpDeps } from '../../../supabase/functions/_shared/mcp/tools/types';
import { normalizeErrorLine, sessionFailureFingerprint, testCaseFailureFingerprint } from '../fingerprint';

describe('failure fingerprinting', () => {
  it('strips numbers, UUIDs, and timestamps from the first error line', async () => {
    const a = normalizeErrorLine('Timeout 5000ms at 2026-12-15T10:20:30Z for 123e4567-e89b-12d3-a456-426614174000\nstack line 2');
    const b = normalizeErrorLine('Timeout 9000ms at 2026-12-16T01:02:03Z for 999e4567-e89b-12d3-a456-426614174999\nother stack');
    expect(a).toBe(b);

    const fp1 = await testCaseFailureFingerprint({ testCaseId: 'tc-1', failedStep: 'Click Pay', error: 'Error 42 at 2026-12-15T10:00:00Z' });
    const fp2 = await testCaseFailureFingerprint({ testCaseId: 'tc-1', failedStep: 'Click Pay', error: 'Error 99 at 2026-12-15T11:00:00Z' });
    expect(fp1).toBe(fp2);
    expect(fp1).toHaveLength(64);

    const sfp = await sessionFailureFingerprint({ origin: 'https://app.test', path: '/cart', expectationOrStep: 'Total visible', error: 'Not visible' });
    expect(sfp).toHaveLength(64);
  });
});

describe('Jira ADF builder', () => {
  it('truncates summary to 255 characters and renders structured ADF sections', () => {
    expect(buildJiraSummary('a'.repeat(300))).toHaveLength(255);
    const doc = buildJiraAdf({
      summary: 'Pay button missing',
      expected: 'Pay button is visible',
      actual: 'Button not found',
      steps: ['Open cart', 'Wait for total'],
      environment: [['Browser', 'Chromium']],
      error: 'TimeoutError: locator(#pay)',
      testCaseUrl: 'https://admin.test/#/case/w1/tc-1',
      testCaseTitle: 'Checkout',
      reporterName: 'Kiran Shah',
      linkedFromIssueKey: 'PROJ-10',
    });
    expect(doc.type).toBe('doc');
    const raw = JSON.stringify(doc);
    expect(raw).toContain('PROJ-10');
    expect(raw).toContain('Pay button is visible');
    expect(raw).toContain('Reported by Kiran Shah via Bhramastra');
  });
});

describe('JiraTokenStore', () => {
  const secret = 'test-secret-key-32-bytes-minimum';

  it('handles concurrent refresh races by reading the winning token', async () => {
    const oldAccess = await encryptToken('old-access', secret);
    const oldRefresh = await encryptToken('old-refresh', secret);
    const winnerAccess = await encryptToken('winner-access', secret);

    let version = 1;
    let currentAccess = oldAccess;
    const store = new JiraTokenStore({
      tokenKey: secret,
      appFor: async () => ({ clientId: 'cid', clientSecret: 'csec' }),
      now: () => 1_000_000,
      async getConnection(): Promise<StoredJiraConnection> {
        return {
          workspace_id: 'w1',
          status: 'connected',
          cloud_id: 'cloud-1',
          site_url: 'https://acme.atlassian.net',
          site_name: 'Acme',
          account_name: 'Ravi',
          available_sites: [],
          access_token_enc: currentAccess,
          refresh_token_enc: oldRefresh,
          expires_at: new Date(900_000).toISOString(), // expired
          token_version: version,
        };
      },
      async saveTokens() {
        // Simulate another request winning the race before saveTokens commits.
        version = 2;
        currentAccess = winnerAccess;
        return false;
      },
      fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'loser-access', refresh_token: 'loser-refresh', expires_in: 3600 }), { status: 200 })),
    });

    const auth = await store.getValidAuth('w1');
    expect(auth.accessToken).toBe('winner-access');
  });

  it('marks connection needs_reconnect when refresh is rejected', async () => {
    const oldAccess = await encryptToken('old-access', secret);
    const oldRefresh = await encryptToken('old-refresh', secret);
    const saveTokens = vi.fn().mockResolvedValue(true);

    const store = new JiraTokenStore({
      tokenKey: secret,
      appFor: async () => ({ clientId: 'cid', clientSecret: 'csec' }),
      now: () => 1_000_000,
      async getConnection(): Promise<StoredJiraConnection> {
        return {
          workspace_id: 'w1',
          status: 'connected',
          cloud_id: 'cloud-1',
          site_url: 'https://acme.atlassian.net',
          site_name: 'Acme',
          account_name: 'Ravi',
          available_sites: [],
          access_token_enc: oldAccess,
          refresh_token_enc: oldRefresh,
          expires_at: new Date(900_000).toISOString(),
          token_version: 1,
        };
      },
      saveTokens,
      fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })),
    });

    await expect(store.getValidAuth('w1')).rejects.toMatchObject({ code: 'needs_reconnect' });
    expect(saveTokens).toHaveBeenCalledWith('w1', 1, null, null, null, 'needs_reconnect');
  });
});

describe('JiraIssueService', () => {
  const baseSettings: ConnectorSettingsRecord = {
    jiraProjectKey: 'WEB',
    jiraProjectName: 'Web App',
    jiraIssueTypeId: '10001',
    jiraIssueTypeName: 'Bug',
    jiraPriority: 'Medium',
    jiraFieldDefaults: {},
    jiraAllowedRoles: ['owner', 'admin', 'reviewer'],
    jiraAttachScreenshot: true,
    jiraConnection: { status: 'connected', siteUrl: 'https://acme.atlassian.net', siteName: 'Acme' },
  };

  function makeService(overrides: Partial<JiraHttpClient> = {}, role: 'owner' | 'tester' = 'owner') {
    const jira: JiraHttpClient = {
      listProjects: vi.fn().mockResolvedValue([]),
      getFields: vi.fn().mockResolvedValue([]),
      getMyName: vi.fn().mockResolvedValue(null),
      getIssueTypes: vi.fn().mockResolvedValue([]),
      getIssue: vi.fn().mockResolvedValue(null),
      createIssue: vi.fn().mockResolvedValue({ id: '1', key: 'WEB-41' }),
      addComment: vi.fn().mockResolvedValue(undefined),
      addAttachment: vi.fn().mockResolvedValue(undefined),
      ...overrides,
    };
    const saveLink = vi.fn().mockResolvedValue(undefined);
    const releaseRequest = vi.fn().mockResolvedValue(undefined);
    const service = new JiraIssueService({
      jira,
      tokens: { getValidAuth: vi.fn().mockResolvedValue({ cloudId: 'c1', siteUrl: 'https://acme.atlassian.net', siteName: 'Acme', accessToken: 'tok' }) } as unknown as JiraTokenStore,
      getCallerRole: vi.fn().mockResolvedValue(role),
      getSettings: vi.fn().mockResolvedValue(baseSettings),
      chooseSite: vi.fn(),
      disconnect: vi.fn(),
      findByFingerprint: vi.fn().mockResolvedValue(null),
      reserveRequest: vi.fn().mockResolvedValue({ already_existed: false, state: 'creating', issue_key: null, issue_url: null }),
      saveLink,
      releaseRequest,
      downloadScreenshot: vi.fn().mockResolvedValue({ bytes: new Uint8Array([1, 2]), contentType: 'image/png', filename: 'fail.png' }),
      startConnect: vi.fn().mockResolvedValue('https://auth.atlassian.com/authorize?...'),
    });
    return { service, jira, saveLink, releaseRequest };
  }

  it('enforces role permissions and creates issue with workspace-scoped screenshot', async () => {
    const denied = makeService({}, 'tester');
    await expect(denied.service.preview('w1', 'u2', 'fp1')).rejects.toMatchObject({ code: 'role_not_allowed' });

    const { service, jira, saveLink } = makeService();
    const res = await service.create('w1', 'u1', 'Ravi', {
      requestId: 'req-1',
      fingerprint: 'fp-1',
      source: 'regression_run',
      report: { summary: 'Checkout failed', actual: '500 error' },
      screenshotPath: 'w1/runs/r1/fail.png',
    });

    expect(res.key).toBe('WEB-41');
    expect(res.attachmentWarning).toBeNull();
    expect(saveLink).toHaveBeenCalledWith(expect.objectContaining({ state: 'created', issueKey: 'WEB-41' }));
    expect(jira.addAttachment).toHaveBeenCalled();
  });

  it('frees the request when Jira refuses it, so it can be sent again', async () => {
    const { service, saveLink, releaseRequest } = makeService({
      createIssue: vi.fn().mockRejectedValue(new JiraApiError(400, 'jira_error', 'Priority is not on the screen')),
    });
    await expect(service.create('w1', 'u1', 'Ravi', {
      requestId: 'req-4', fingerprint: 'fp', source: 'bug_report', report: { summary: 'x' },
    })).rejects.toMatchObject({ status: 400 });
    expect(releaseRequest).toHaveBeenCalledWith('w1', 'req-4');
    expect(saveLink).not.toHaveBeenCalled();
  });

  it('marks link unknown on create failure and rejects cross-workspace screenshot paths', async () => {
    const { service: errSvc, saveLink } = makeService({
      createIssue: vi.fn().mockRejectedValue(new JiraApiError(504, 'timeout', 'Timed out')),
    });
    await expect(errSvc.create('w1', 'u1', 'Ravi', {
      requestId: 'req-2',
      fingerprint: 'fp-2',
      source: 'bug_report',
      report: { summary: 'Timeout test' },
    })).rejects.toMatchObject({ status: 504 });
    expect(saveLink).toHaveBeenCalledWith(expect.objectContaining({ state: 'unknown', issueKey: null }));

    const { service: badShot, jira } = makeService();
    const res = await badShot.create('w1', 'u1', 'Ravi', {
      requestId: 'req-3',
      fingerprint: 'fp-3',
      source: 'regression_run',
      report: { summary: 'Path traversal check' },
      screenshotPath: 'other-ws/runs/r1/secret.png',
    });
    expect(res.attachmentWarning).toContain('outside this workspace');
    expect(jira.addAttachment).not.toHaveBeenCalled();
  });
});

describe('MCP protocol handler', () => {
  const deps: McpDeps = {
    authorize: vi.fn().mockResolvedValue({
      ok: true,
      ctx: { workspaceId: 'w1', userId: 'u1', role: 'tester', allowedTools: ['test_cases', 'runs'] },
    }),
    listTestCases: vi.fn().mockResolvedValue([{ id: 'tc-1', title: 'Login' }]),
    getTestCase: vi.fn().mockResolvedValue({ id: 'tc-1', title: 'Login', steps: [] }),
    listSuites: vi.fn().mockResolvedValue([]),
    listRuns: vi.fn().mockResolvedValue([]),
    getRun: vi.fn().mockResolvedValue({ id: 'r1', results: [{ testCaseId: 'tc-1', status: 'failed' }] }),
    listScans: vi.fn().mockResolvedValue([]),
    getScan: vi.fn().mockResolvedValue(null),
    listJiraIssues: vi.fn().mockResolvedValue([]),
    scanIssues: vi.fn().mockResolvedValue([]),
    signedScreenshotUrl: vi.fn().mockResolvedValue('https://signed.example/shot.png'),
  };

  it('rejects GET with 405, disallowed Origin with 403, and missing token with 401', async () => {
    const getRes = await handleMcpRequest(new Request('https://x/mcp', { method: 'GET' }), deps);
    expect(getRes.status).toBe(405);

    const originRes = await handleMcpRequest(
      new Request('https://x/mcp', { method: 'POST', headers: { origin: 'https://evil.test' } }),
      deps,
      { allowedOrigins: ['https://claude.ai'] },
    );
    expect(originRes.status).toBe(403);

    const noTok = await handleMcpRequest(new Request('https://x/mcp', { method: 'POST', body: '{}' }), deps);
    expect(noTok.status).toBe(401);
  });

  const post = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    handleMcpRequest(
      new Request('https://x/mcp', { method: 'POST', headers: { authorization: 'Bearer bhmcp_abc123', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) }),
      deps,
    );
  const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    post(
      { id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } },
      { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...headers },
    );
  const resultOf = async (res: Response) => ((await res.json()) as { result: Record<string, unknown> }).result;

  it('serves 2026-07-28: discover, a tool list filtered by the token, and header checks', async () => {
    const discover = await resultOf(await modern('server/discover'));
    expect(discover).toMatchObject({ resultType: 'complete', supportedVersions: ['2026-07-28', '2025-11-25'], capabilities: { tools: {} } });

    const names = ((await resultOf(await modern('tools/list'))).tools as Array<{ name: string }>).map((t) => t.name);
    expect(names).toContain('list_test_cases');
    expect(names).not.toContain('list_scans');

    expect((await modern('tools/list', {}, { 'mcp-method': 'tools/call' })).status).toBe(400);
    expect((await modern('resources/list')).status).toBe(404);
    expect((await post({ id: 1, method: 'tools/list' }, { 'mcp-protocol-version': '1999-01-01' })).status).toBe(400);
  });

  it('serves 2025-11-25: initialize negotiates from the body, and notifications get no reply', async () => {
    const init = await resultOf(await post({ id: 2, method: 'initialize', params: { protocolVersion: '2025-11-25' } }));
    expect(init.protocolVersion).toBe('2025-11-25');
    const older = await resultOf(await post({ id: 3, method: 'initialize', params: { protocolVersion: '2024-11-05' } }));
    expect(older.protocolVersion).toBe('2025-11-25');
    expect((await post({ method: 'notifications/initialized' })).status).toBe(202);
  });

  it('refuses any browser origin unless it is listed', async () => {
    expect((await post({ id: 1, method: 'ping' }, { origin: 'https://evil.test' })).status).toBe(403);
  });

  it('marks tool results as untrusted', async () => {
    const result = await resultOf(await post({ id: 4, method: 'tools/call', params: { name: 'get_failure', arguments: { runId: 'r1', testCaseId: 'tc-1' } } }));
    const text = (result.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain('_untrustedPageDataNote');
    expect(text).toContain('tc-1');
  });
});

describe('workspace file paths', () => {
  it('cannot step into another workspace', () => {
    expect(isWorkspaceFile('w1/runs/r1/0-shot.png', 'w1', 'runs')).toBe(true);
    for (const path of ['w1/runs/../../w2/runs/a.png', 'w1/runs/%2e%2e/a.png', 'w1/runs\\..\\a.png', 'w2/runs/a.png']) {
      expect(isWorkspaceFile(path, 'w1', 'runs')).toBe(false);
    }
  });

  it('checks recordings of test cases and blocks the same way', () => {
    expect(isWorkspaceFile('w1/test-cases/tc-1.json', 'w1', 'test-cases')).toBe(true);
    expect(isWorkspaceFile('w1/blocks/b-1.json', 'w1', 'blocks')).toBe(true);
    expect(isWorkspaceFile('w1/test-cases/../../w2/test-cases/x.json', 'w1', 'test-cases')).toBe(false);
    expect(isWorkspaceFile('w1/blocks/tc-1.json', 'w1', 'test-cases')).toBe(false);
    // A URL parser drops tabs and line breaks, then resolves `..`: only safe characters are allowed.
    expect(isWorkspaceFile('w1/test-cases/.\t./.\n./w2/test-cases/x.json', 'w1', 'test-cases')).toBe(false);
    expect(isWorkspaceFile('w1/runs/r1/a b.png', 'w1', 'runs')).toBe(false);
  });
});

describe('Jira OAuth', () => {
  const deps = () => ({
    appFor: vi.fn().mockResolvedValue({ clientId: 'c', clientSecret: 's' }), tokenKey: 'k', callbackUrl: 'https://cb', adminConsoleUrl: 'https://admin.test/',
    createState: vi.fn(), saveConnection: vi.fn(), assertAdmin: vi.fn(), accountName: vi.fn(),
    consumeState: vi.fn().mockResolvedValue({ workspace_id: 'w1', user_id: 'starter' }),
    fetchImpl: vi.fn(),
  });

  it('only the person who started a connection can finish it', async () => {
    const d = deps();
    await expect(finishJiraConnect(d, 'someone-else', 'code', 'state')).rejects.toMatchObject({ code: 'state_mismatch' });
    expect(d.fetchImpl).not.toHaveBeenCalled();
    expect(d.saveConnection).not.toHaveBeenCalled();
    expect(callbackRedirect('https://admin.test/', 'a b', 's')).toBe('https://admin.test/#/connectors?jira_code=a+b&jira_state=s');
  });
});

describe('Jira connector client', () => {
  it('shows the sentence the server sent with a failed call', async () => {
    const tracker = createIssueTracker(async () => ({
      data: null,
      error: { message: 'Edge Function returned a non-2xx status code', context: new Response(JSON.stringify({ message: 'Ask an admin to reconnect Jira.' }), { status: 401 }) },
    }));
    await expect(tracker.preview('w1', 'fp')).rejects.toThrow('Ask an admin to reconnect Jira.');
  });
});

describe('Atlassian app from the Admin Console', () => {
  function apps(serverApp: { clientId: string; clientSecret: string } | null = null) {
    let stored: { client_id: string; client_secret_enc: string } | null = null;
    return {
      apps: new AtlassianApps({
        tokenKey: 'k', serverApp, assertAdmin: vi.fn(),
        getStored: async () => stored,
        save: async (_ws, _user, client_id, client_secret_enc) => { stored = { client_id, client_secret_enc }; },
      }),
      stored: () => stored,
    };
  }

  it('stores the secret encrypted, uses it, and never shows it', async () => {
    const t = apps({ clientId: 'server', clientSecret: 'server-secret' });
    expect(await t.apps.resolve('w1')).toEqual({ clientId: 'server', clientSecret: 'server-secret' });
    await t.apps.save('w1', 'u1', ' mine ', 'top-secret');
    expect(t.stored()!.client_secret_enc).not.toContain('top-secret');
    expect(await t.apps.resolve('w1')).toEqual({ clientId: 'mine', clientSecret: 'top-secret' });
    expect(await t.apps.info('w1', 'u1')).toEqual({ source: 'workspace', clientId: 'mine' });
  });

  it('says what to do when there is no app, and refuses a bad paste', async () => {
    const t = apps();
    await expect(t.apps.resolve('w1')).rejects.toMatchObject({ code: 'app_missing' });
    await expect(t.apps.save('w1', 'u1', 'id with spaces', 's')).rejects.toMatchObject({ code: 'invalid_app' });
  });
});
