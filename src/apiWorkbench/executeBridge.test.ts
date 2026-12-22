// @vitest-environment node
import { WORKBENCH_BRIDGE_VERSION, type ExecutionEvent } from '@bhramastra/api-contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserExecuteDeps, createExecuteBridge, FIRST_MESSAGE_TIMEOUT_MS, MAX_EXECUTIONS, PORT_NAME } from './executeBridge';
import { withApproval, type ApprovalStore } from './destinationApprovals';
import type { ApprovalOutcome } from './approvalPrompt';
import { createTokenStorage, tokenFor } from './oauthTokens';
import { createSecretStorage, type SecretScope } from './secretStore';
import { settingsFrom } from './oauthProvider';
import { settingsKey } from '@bhramastra/api-core';

const origin = 'http://localhost:5174';
const userId = '01c46c0c-20f5-40b9-a7a9-ac121130ef71';
const otherId = '2c2c2080-e38b-4e58-a38e-b131dc1d7d6d';
const workspaceId = '0bc18ecb-f7a1-4011-8b22-cf93cc54fdd6';
const executionId = '9d7f4b1e-6a2c-4c7e-8f1d-3b5a7c9e1f20';
const sender = { origin, frameId: 0 };

const definition = {
  id: 'draft', revision: 1, method: 'GET', url: 'https://api.test/items',
  query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1_000, headersMs: 2_000, totalMs: 3_000 } },
};
const execute = (over: object = {}) => ({
  type: 'BHRAMASTRA_WORKBENCH_EXECUTE', version: WORKBENCH_BRIDGE_VERSION, executionId,
  userId, workspaceId, definition, variables: {}, ...over,
});

function fakePort(over: { name?: string; sender?: object } = {}) {
  let onMessage: (m: unknown) => void = () => {};
  let onDisconnect: () => void = () => {};
  const posted: any[] = [];
  const port = {
    name: over.name ?? PORT_NAME,
    sender: ('sender' in over ? over.sender : sender) as never,
    postMessage: vi.fn((m: unknown) => { posted.push(m); }),
    disconnect: vi.fn(() => onDisconnect()),
    onMessage: { addListener: (l: (m: unknown) => void) => { onMessage = l; } },
    onDisconnect: { addListener: (l: () => void) => { onDisconnect = l; } },
  };
  return { port: port as never, raw: port, posted, send: (m: unknown) => onMessage(m), drop: () => onDisconnect() };
}

function setup(opts: { store?: ApprovalStore; outcome?: ApprovalOutcome | (() => Promise<ApprovalOutcome>) } = {}) {
  let store: ApprovalStore = opts.store ?? { v: 1, items: [] };
  const access = {
    currentUserId: vi.fn<() => Promise<string | null>>().mockResolvedValue(userId),
    workspaces: vi.fn(async () => [{ id: workspaceId, name: 'Acme', signInAllowed: true }]),
    workspaceEnabled: vi.fn<(id: string) => Promise<boolean>>().mockResolvedValue(true),
  };
  const approvals = {
    read: vi.fn(async () => store),
    approve: vi.fn(async (u: string, o: string) => { store = withApproval(store, u, o, 1); }),
  };
  const prompt = {
    request: vi.fn(async () => (typeof opts.outcome === 'function' ? opts.outcome() : opts.outcome ?? 'approved')),
    cancel: vi.fn(),
  };
  const runnerExecute = vi.fn(async (input: { executionId: string }, sink: { emit(e: ExecutionEvent): void }, _signal?: AbortSignal) => {
    sink.emit({ executionId: input.executionId, seq: 1, type: 'accepted', data: {} });
    sink.emit({ executionId: input.executionId, seq: 2, type: 'completed', data: { outcome: 'response', status: 200, truncated: false } });
    return { outcome: 'response', status: 200, truncated: false } as const;
  });
  const createRunner = vi.fn((_origins: string[], _scope?: SecretScope) => ({ execute: runnerExecute as never }));
  const onConnect = createExecuteBridge({ origin, access, approvals, prompt, createRunner });
  return { onConnect, access, approvals, prompt, createRunner, runnerExecute };
}

function fakeArea() {
  const data: Record<string, unknown> = {};
  return {
    get: async (key: string) => ({ [key]: data[key] }),
    set: async (items: Record<string, unknown>) => { Object.assign(data, items); },
  };
}

const refused = (reason: string) => ({ type: 'BHRAMASTRA_WORKBENCH_REFUSED', version: 1, executionId, reason });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('execute bridge: who may connect', () => {
  it.each([
    { sender: { origin: 'http://localhost:5175', frameId: 0 } },
    { sender: { origin, frameId: 1 } },
    { sender: { origin, frameId: 0, id: 'other-extension' } },
    { sender: undefined },
    { name: 'something-else' },
  ])('disconnects silently (%j)', async (over) => {
    const { onConnect, access } = setup();
    const p = fakePort(over as never);
    onConnect(p.port);
    expect(p.raw.disconnect).toHaveBeenCalled();
    expect(p.posted).toEqual([]);
    expect(access.currentUserId).not.toHaveBeenCalled();
  });

  it('disconnects when the first message is garbage or too late', async () => {
    const { onConnect } = setup();
    const bad = fakePort();
    onConnect(bad.port);
    bad.send({ type: 'BHRAMASTRA_WORKBENCH_EXECUTE', extra: 1 });
    expect(bad.raw.disconnect).toHaveBeenCalled();

    const slow = fakePort();
    onConnect(slow.port);
    await vi.advanceTimersByTimeAsync(FIRST_MESSAGE_TIMEOUT_MS);
    expect(slow.raw.disconnect).toHaveBeenCalled();
    expect(slow.posted).toEqual([]);
  });

  it('refuses a version it does not speak, without checking the account', async () => {
    const { onConnect, access } = setup();
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ version: WORKBENCH_BRIDGE_VERSION + 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(p.posted).toEqual([refused('incompatible')]);
    expect(access.currentUserId).not.toHaveBeenCalled();
  });
});

describe('execute bridge: access', () => {
  it.each([
    ['sign_in_required', (a: ReturnType<typeof setup>['access']) => a.currentUserId.mockResolvedValue(null)],
    ['account_mismatch', (a: ReturnType<typeof setup>['access']) => a.currentUserId.mockResolvedValue(otherId)],
    ['workspace_unavailable', (a: ReturnType<typeof setup>['access']) => a.workspaceEnabled.mockResolvedValue(false)],
    ['check_failed', (a: ReturnType<typeof setup>['access']) => a.workspaces.mockRejectedValue(new Error('boom'))],
  ])('refuses with %s and never runs', async (status, arrange) => {
    const ctx = setup();
    arrange(ctx.access);
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(p.posted).toEqual([refused(status)]);
    expect(ctx.createRunner).not.toHaveBeenCalled();
    expect(ctx.prompt.request).not.toHaveBeenCalled();
  });
});

describe('execute bridge: approval', () => {
  it('runs an approved destination without asking and closes the port after the last event', async () => {
    const ctx = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.prompt.request).not.toHaveBeenCalled();
    expect(ctx.createRunner).toHaveBeenCalledWith(['https://api.test'], { userId, workspaceId, origin: 'https://api.test' });
    expect(p.posted.map((m) => m.type)).toEqual(['BHRAMASTRA_WORKBENCH_EVENT', 'BHRAMASTRA_WORKBENCH_EVENT']);
    expect(p.raw.disconnect).toHaveBeenCalled();
  });

  it("does not reuse another account's approval", async () => {
    const ctx = setup({ store: withApproval({ v: 1, items: [] }, otherId, 'https://api.test', 1), outcome: 'denied' });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.prompt.request).toHaveBeenCalled();
  });

  it('asks, stores the approval, verifies again, then runs', async () => {
    const ctx = setup();
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute({ definition: { ...definition, method: 'post' } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.prompt.request).toHaveBeenCalledWith({
      userId, workspaceName: 'Acme', consoleOrigin: origin, origin: 'https://api.test', method: 'POST',
    });
    expect(ctx.approvals.approve).toHaveBeenCalledWith(userId, 'https://api.test');
    expect(ctx.access.currentUserId.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(p.posted.slice(0, 2).map((m) => m.state)).toEqual(['approval_required', 'approved']);
    expect(ctx.runnerExecute).toHaveBeenCalledOnce();
  });

  it.each([
    ['denied', 'approval_denied'], ['timeout', 'approval_timeout'], ['busy', 'approval_busy'],
  ] as const)('does not run after %s', async (outcome, reason) => {
    const ctx = setup({ outcome });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(p.posted[1]).toEqual(refused(reason));
    expect(ctx.runnerExecute).not.toHaveBeenCalled();
    expect(ctx.approvals.approve).not.toHaveBeenCalled();
  });

  it('refuses when the account changed while the window was open', async () => {
    const ctx = setup({ outcome: async () => {
      ctx.access.currentUserId.mockResolvedValue(otherId);
      return 'approved';
    } });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(p.posted.at(-1)).toEqual(refused('account_mismatch'));
    expect(ctx.runnerExecute).not.toHaveBeenCalled();
  });

  it('cancels the open prompt when the Console disconnects', async () => {
    let release: (o: ApprovalOutcome) => void = () => {};
    const ctx = setup({ outcome: () => new Promise((resolve) => { release = resolve; }) });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    p.drop();
    expect(ctx.prompt.cancel).toHaveBeenCalled();
    release('denied');
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.runnerExecute).not.toHaveBeenCalled();
  });

  it('closes the prompt when the Console cancels while it is open', async () => {
    const ctx = setup({ outcome: () => new Promise(() => {}) });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    p.send({ type: 'BHRAMASTRA_WORKBENCH_CANCEL', version: 1, executionId });
    expect(ctx.prompt.cancel).toHaveBeenCalledOnce();
  });

  it('tells the Console it was cancelled before anything was sent, and then closes', async () => {
    let release: (o: ApprovalOutcome) => void = () => {};
    const ctx = setup({ outcome: () => new Promise((resolve) => { release = resolve; }) });
    ctx.prompt.cancel.mockImplementation(() => release('denied'));
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    p.send({ type: 'BHRAMASTRA_WORKBENCH_CANCEL', version: 1, executionId });
    await vi.advanceTimersByTimeAsync(0);
    expect(p.posted.at(-1)).toEqual({
      type: 'BHRAMASTRA_WORKBENCH_EVENT', version: 1,
      event: { executionId, seq: 1, type: 'error', data: { outcome: 'cancelled', sent: false } },
    });
    expect(p.raw.disconnect).toHaveBeenCalled();
  });

  it('stores an approval only after the account is checked again', async () => {
    const ctx = setup({ outcome: async () => {
      ctx.access.currentUserId.mockResolvedValue(otherId);
      return 'approved';
    } });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.approvals.approve).not.toHaveBeenCalled();
  });

  it('refuses with check_failed when storage fails, before anything runs', async () => {
    const ctx = setup();
    ctx.approvals.read.mockRejectedValue(new Error('quota'));
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(p.posted).toEqual([refused('check_failed')]);
    expect(ctx.runnerExecute).not.toHaveBeenCalled();

    const failing = setup();
    failing.approvals.approve.mockRejectedValue(new Error('quota'));
    const q = fakePort();
    failing.onConnect(q.port);
    q.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(q.posted.at(-1)).toEqual(refused('check_failed'));
  });

  it('sends a request that does not compile to the runner with no approved origin and no prompt', async () => {
    const ctx = setup();
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute({ definition: { ...definition, url: 'not a url' } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.prompt.request).not.toHaveBeenCalled();
    expect(ctx.createRunner).toHaveBeenCalledWith([], undefined);
  });

  it('builds variables itself with the native profile', async () => {
    const ctx = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute({ variables: { host: 'x' } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.runnerExecute.mock.calls[0]![0]).toMatchObject({
      compileOptions: { profile: 'native', scopes: { local: { host: 'x' } } },
    });
  });
});

describe('execute bridge: running', () => {
  it('aborts the runner on cancel and on disconnect, and ignores other ids', async () => {
    for (const how of ['cancel', 'drop'] as const) {
      const ctx = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
      let signal: AbortSignal | undefined;
      ctx.runnerExecute.mockImplementation(async (_input: unknown, _sink: unknown, s?: AbortSignal) => { signal = s; await new Promise(() => {}); return undefined as never; });
      const p = fakePort();
      ctx.onConnect(p.port);
      p.send(execute());
      await vi.advanceTimersByTimeAsync(0);
      p.send({ type: 'BHRAMASTRA_WORKBENCH_CANCEL', version: 1, executionId: otherId });
      p.send({ type: 'BHRAMASTRA_WORKBENCH_PING', version: 1, executionId });
      expect(signal?.aborted).toBe(false);
      if (how === 'cancel') p.send({ type: 'BHRAMASTRA_WORKBENCH_CANCEL', version: 1, executionId });
      else p.drop();
      expect(signal?.aborted).toBe(true);
    }
  });

  it('ignores a second EXECUTE on the same port', async () => {
    const ctx = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    const p = fakePort();
    ctx.onConnect(p.port);
    p.send(execute());
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.runnerExecute).toHaveBeenCalledOnce();
  });

  it('refuses a fifth parallel execution', async () => {
    const ctx = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    ctx.runnerExecute.mockImplementation(() => new Promise(() => {}));
    const ids = Array.from({ length: MAX_EXECUTIONS + 1 }, (_, i) => `9d7f4b1e-6a2c-4c7e-8f1d-3b5a7c9e1f2${i}`);
    const ports = ids.map((id) => {
      const p = fakePort();
      ctx.onConnect(p.port);
      p.send(execute({ executionId: id }));
      return p;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ports.at(-1)!.posted).toEqual([{ ...refused('busy'), executionId: ids.at(-1) }]);
    expect(ctx.runnerExecute).toHaveBeenCalledTimes(MAX_EXECUTIONS);
  });

  it('counts every running port, even ones that reuse an execution id', async () => {
    const ctx = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    ctx.runnerExecute.mockImplementation(() => new Promise(() => {}));
    const ports = Array.from({ length: MAX_EXECUTIONS + 1 }, () => {
      const p = fakePort();
      ctx.onConnect(p.port);
      p.send(execute());
      return p;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ports.at(-1)!.posted).toEqual([refused('busy')]);
    expect(ctx.runnerExecute).toHaveBeenCalledTimes(MAX_EXECUTIONS);
  });

  it('keeps working when the Console port is already gone', async () => {
    const ctx = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    const p = fakePort();
    p.raw.postMessage.mockImplementation(() => { throw new Error('disconnected'); });
    ctx.onConnect(p.port);
    p.send(execute());
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.runnerExecute).toHaveBeenCalled();
  });
});

describe('execute bridge with the real browser runner', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('never lets an echoed credential, or an unapproved destination, reach the Console', async () => {
    vi.useRealTimers();
    const secret = 'canary-token-9f3a';
    const fetchMock = vi.fn(async (request: Request) => new Response(
      JSON.stringify({ echoed: request.headers.get('authorization') }),
      { status: 200, headers: { 'content-type': 'application/json', 'x-echo-authorization': request.headers.get('authorization') ?? '' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    const base = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1), outcome: 'denied' });
    const onConnect = createExecuteBridge(createBrowserExecuteDeps({ origin, access: base.access, approvals: base.approvals, prompt: base.prompt, secrets: createSecretStorage(fakeArea() as never) }));
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ definition: { ...definition, headers: [{ key: 'Authorization', value: `Bearer ${secret}`, enabled: true }] } }));
    await vi.waitFor(() => expect(p.raw.disconnect).toHaveBeenCalled());

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.stringify(p.posted)).not.toContain(secret);
    expect(p.posted.some((m) => m.event?.type === 'completed')).toBe(true);

    const blocked = fakePort();
    onConnect(blocked.port);
    blocked.send(execute({ definition: { ...definition, url: 'https://evil.test/' } }));
    await vi.waitFor(() => expect(blocked.raw.disconnect).toHaveBeenCalled());
    expect(blocked.posted.at(-1)).toMatchObject({ reason: 'approval_denied' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('execute bridge: secrets', () => {
  afterEach(() => vi.unstubAllGlobals());
  const canary = 'canary-Secret.value/9f3a+z==';
  const scope: SecretScope = { userId, workspaceId, origin: 'https://api.test' };
  const bearer = { type: 'bearer', values: { token: { secret: 'token' } } };

  /** The real runner and bridge, a fake network, and a secret store the test fills. */
  async function run(opts: { auth: object; url?: string; saved?: Array<[SecretScope, string, string]>; echo?: boolean }) {
    vi.useRealTimers();
    const area = fakeArea();
    const secrets = createSecretStorage(area as never);
    for (const [where, name, value] of opts.saved ?? [[scope, 'token', canary]]) await secrets.save(where, name, value);
    const fetchMock = vi.fn(async (request: Request) => {
      const seen = { authorization: request.headers.get('authorization'), key: request.headers.get('x-api-key'), url: request.url };
      return new Response(opts.echo === false ? 'ok' : JSON.stringify(seen), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-echo': request.headers.get('authorization') ?? request.headers.get('x-api-key') ?? '' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const base = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    const onConnect = createExecuteBridge(createBrowserExecuteDeps({ origin, access: base.access, approvals: base.approvals, prompt: base.prompt, secrets }));
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ definition: { ...definition, url: opts.url ?? definition.url, auth: opts.auth } }));
    await vi.waitFor(() => expect(p.raw.disconnect).toHaveBeenCalled());
    return { p, fetchMock };
  }

  const forms = (value: string) => [
    value, btoa(value), encodeURIComponent(value), JSON.stringify(value).slice(1, -1), btoa(`user:${value}`),
  ];
  const expectNoLeak = (posted: unknown[]) => {
    const text = JSON.stringify(posted);
    for (const form of forms(canary)) expect(text).not.toContain(form);
  };

  it('sends Bearer with the person\'s secret for the approved address, and never shows it to the Console', async () => {
    const { p, fetchMock } = await run({ auth: bearer });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]![0].headers.get('authorization')).toBe(`Bearer ${canary}`);
    expect(p.posted.some((m) => m.event?.type === 'completed')).toBe(true);
    expectNoLeak(p.posted);
  });

  it('sends an API key in a header and in the query', async () => {
    const header = await run({ auth: { type: 'api_key', values: { location: 'header', name: 'X-Api-Key', value: { secret: 'token' } } } });
    expect(header.fetchMock.mock.calls[0]![0].headers.get('x-api-key')).toBe(canary);
    expectNoLeak(header.p.posted);

    const query = await run({ auth: { type: 'api_key', values: { location: 'query', name: 'key', value: { secret: 'token' } } } });
    expect(new URL(query.fetchMock.mock.calls[0]![0].url).searchParams.get('key')).toBe(canary);
    expectNoLeak(query.p.posted);
  });

  it('sends Basic, and keeps the encoded form out of the Console too', async () => {
    const { p, fetchMock } = await run({ auth: { type: 'basic', values: { username: 'user', password: { secret: 'token' } } } });
    expect(fetchMock.mock.calls[0]![0].headers.get('authorization')).toBe(`Basic ${btoa(`user:${canary}`)}`);
    expectNoLeak(p.posted);
  });

  it('stops before sending, and names the secret, when it is not set', async () => {
    const { p, fetchMock } = await run({ auth: bearer, saved: [] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(p.posted)).toContain('missing_secret');
    expect(JSON.stringify(p.posted)).toContain('token');
  });

  it.each([
    ['another address', { ...scope, origin: 'https://evil.test' }],
    ['another account', { ...scope, userId: otherId }],
    ['another workspace', { ...scope, workspaceId: '5a5a5a5a-1111-4222-8333-444455556666' }],
  ])('does not use a secret that was set for %s', async (_label, where) => {
    const { p, fetchMock } = await run({ auth: bearer, saved: [[where, 'token', canary]] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(p.posted)).toContain('missing_secret');
    expectNoLeak(p.posted);
  });

  it('refuses an Authorization header next to Bearer authentication, without sending', async () => {
    vi.useRealTimers();
    const area = fakeArea();
    const secrets = createSecretStorage(area as never);
    await secrets.save(scope, 'token', canary);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const base = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    const onConnect = createExecuteBridge(createBrowserExecuteDeps({ origin, access: base.access, approvals: base.approvals, prompt: base.prompt, secrets }));
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ definition: { ...definition, auth: bearer, headers: [{ key: 'Authorization', value: 'Bearer other', enabled: true }] } }));
    await vi.waitFor(() => expect(p.raw.disconnect).toHaveBeenCalled());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(p.posted)).toContain('auth_conflict');
    expectNoLeak(p.posted);
  });

  it('gives no secrets to a request that does not compile', async () => {
    const { p, fetchMock } = await run({ auth: bearer, url: 'not a url' });
    expect(fetchMock).not.toHaveBeenCalled();
    expectNoLeak(p.posted);
  });
});


// WB-EXE-05: OAuth 2.0 through the real runner, with a fake token endpoint and a fake API.
describe('execute bridge: OAuth 2.0', () => {
  const IDP = 'https://auth.test';
  const API = 'https://api.test';
  const accessToken = 'access-canary-Zq81xK';
  const refreshToken = 'refresh-canary-Pw42mN';
  const clientSecret = 'client-canary-Tj90vB';
  const scope: SecretScope = { userId, workspaceId, origin: IDP };
  const ccValues = {
    grant: 'client_credentials', tokenUrl: `${IDP}/oauth/token`, authUrl: '', clientId: 'workbench',
    clientSecret: { secret: 'client_secret' }, scopes: 'read', audience: '', clientAuth: 'basic',
  } as const;
  const oauth = (values: object = {}) => ({ type: 'oauth2', values: { ...ccValues, ...values } });

  const forms = (value: string) => [value, btoa(value), encodeURIComponent(value), JSON.stringify(value).slice(1, -1)];
  const expectNoLeak = (posted: unknown[]) => {
    const text = JSON.stringify(posted);
    for (const secret of [accessToken, refreshToken, clientSecret, `workbench:${clientSecret}`]) {
      for (const form of forms(secret)) expect(text).not.toContain(form);
    }
  };

  async function run(opts: {
    auth?: object; approved?: string[]; clientSecretSet?: boolean; withTokens?: boolean; cached?: boolean;
    token?: () => Response; api?: (call: number) => Response;
  } = {}) {
    vi.useRealTimers();
    const secrets = createSecretStorage(fakeArea() as never);
    if (opts.clientSecretSet !== false) await secrets.save(scope, 'client_secret', clientSecret);
    const tokens = createTokenStorage(fakeArea() as never);
    if (opts.cached) {
      await tokens.save({
        userId, workspaceId, origin: API, settingsKey: settingsKey(settingsFrom(ccValues as never)), tokenOrigin: IDP,
        grant: 'client_credentials', accessToken: 'cached-old-token', refreshToken, obtainedAt: Date.now(), usableUntil: Date.now() + 3_600_000,
      });
    }
    let apiCalls = 0;
    const calls: { url: string; authorization: string | null; body?: string }[] = [];
    const fetchMock = vi.fn(async (input: string | Request, init?: RequestInit) => {
      if (typeof input === 'string') {
        calls.push({ url: input, authorization: new Headers(init?.headers).get('authorization'), body: String(init?.body) });
        return opts.token?.() ?? new Response(JSON.stringify({ access_token: accessToken, refresh_token: refreshToken, token_type: 'Bearer', expires_in: 3600 }), { status: 200 });
      }
      calls.push({ url: input.url, authorization: input.headers.get('authorization') });
      apiCalls++;
      if (opts.api) return opts.api(apiCalls);
      return new Response(JSON.stringify({ youSent: input.headers.get('authorization') }), {
        status: 200, headers: { 'content-type': 'application/json', 'x-echo': input.headers.get('authorization') ?? '' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    let store: ApprovalStore = { v: 1, items: [] };
    for (const approved of opts.approved ?? [API, IDP]) store = withApproval(store, userId, approved, 1);
    const base = setup({ store });
    const onConnect = createExecuteBridge(createBrowserExecuteDeps({
      origin, access: base.access, approvals: base.approvals, prompt: base.prompt, secrets,
      ...(opts.withTokens === false ? {} : { tokens }),
    }));
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ definition: { ...definition, auth: opts.auth ?? oauth() } }));
    await vi.waitFor(() => expect(p.raw.disconnect).toHaveBeenCalled());
    return { p, calls, fetchMock, tokens };
  }

  it('gets a token for client credentials, sends it to the API, and never shows any secret to the Console', async () => {
    const { p, calls, tokens } = await run();
    expect(calls.map((c) => c.url)).toEqual([`${IDP}/oauth/token`, `${API}/items`]);
    expect(calls[0]!.authorization).toBe(`Basic ${btoa(`workbench:${clientSecret}`)}`);
    expect(calls[1]!.authorization).toBe(`Bearer ${accessToken}`);
    expect(p.posted.some((m) => m.event?.type === 'completed' && m.event.data.status === 200)).toBe(true);
    expectNoLeak(p.posted);
    expect(tokenFor(await tokens.read(), { userId, workspaceId, origin: API, settingsKey: settingsKey(settingsFrom(ccValues as never)) }))
      .toMatchObject({ accessToken, refreshToken });
  });

  it('uses the stored token without calling the token endpoint', async () => {
    const { p, calls } = await run({ cached: true });
    expect(calls.map((c) => c.url)).toEqual([`${API}/items`]);
    expect(calls[0]!.authorization).toBe('Bearer cached-old-token');
    expectNoLeak(p.posted);
  });

  it('renews the token once when the API refuses the stored one, and tells the Console', async () => {
    const { p, calls } = await run({ cached: true, api: (n) => new Response(n === 1 ? 'expired' : 'ok', { status: n === 1 ? 401 : 200 }) });
    expect(calls.map((c) => c.url)).toEqual([`${API}/items`, `${IDP}/oauth/token`, `${API}/items`]);
    expect(calls[2]!.authorization).toBe(`Bearer ${accessToken}`);
    expect(JSON.stringify(p.posted)).toContain('token_renewed');
    expectNoLeak(p.posted);
  });

  it('does not call a token address the person has not approved', async () => {
    const { p, fetchMock } = await run({ approved: [API] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(p.posted)).toContain('oauth_not_approved');
    expectNoLeak(p.posted);
  });

  it('stops before any call when the client secret is not set, and names it', async () => {
    const { p, fetchMock } = await run({ clientSecretSet: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(p.posted)).toContain('missing_secret');
    expect(JSON.stringify(p.posted)).toContain('client_secret');
  });

  it('asks for Get token for authorization code without a token, and sends nothing', async () => {
    const { p, fetchMock } = await run({ auth: oauth({ grant: 'authorization_code', authUrl: `${IDP}/oauth/authorize`, clientSecret: null, clientAuth: 'body' }) });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(p.posted)).toContain('oauth_token_required');
  });

  it('shows only the error name when the token endpoint refuses, never its description or the secret', async () => {
    const { p, fetchMock } = await run({
      token: () => new Response(JSON.stringify({ error: 'invalid_client', error_description: `wrong secret ${clientSecret}` }), { status: 401 }),
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.stringify(p.posted)).toContain('oauth_token_failed');
    expect(JSON.stringify(p.posted)).toContain('invalid_client');
    expect(JSON.stringify(p.posted)).not.toContain('wrong secret');
    expectNoLeak(p.posted);
  });

  it('masks tokens the API echoes back, in the body and in a header', async () => {
    const { p } = await run({
      api: () => new Response(JSON.stringify({ token: accessToken, refresh: refreshToken }), { status: 200, headers: { 'x-leak': refreshToken, 'content-type': 'application/json' } }),
    });
    expect(p.posted.some((m) => m.event?.type === 'completed')).toBe(true);
    expectNoLeak(p.posted);
  });

  it('refuses OAuth 2.0 when the bridge has no token store, and sends nothing', async () => {
    const { p, fetchMock } = await run({ withTokens: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(p.posted)).toContain('invalid_auth');
  });

  it('decodes base64 attachments for multipart uploads and skips approval when a required file is missing', async () => {
    vi.useRealTimers();
    const fetchMock = vi.fn(async (request: Request) => {
      const form = await request.formData();
      const file = form.get('doc') as File;
      return new Response(JSON.stringify({ note: form.get('note'), name: file.name, size: file.size }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const multipartDef = {
      ...definition,
      method: 'POST',
      body: {
        kind: 'multipart',
        parts: [
          { kind: 'text', key: 'note', value: 'hi', enabled: true },
          { kind: 'file', key: 'doc', fileRef: 'doc.txt', enabled: true, contentType: 'text/plain' },
        ],
      },
    };
    const missingCtx = setup();
    const missingBridge = createExecuteBridge(createBrowserExecuteDeps({
      origin, access: missingCtx.access, approvals: missingCtx.approvals, prompt: missingCtx.prompt, secrets: createSecretStorage(fakeArea() as never),
    }));
    const missingPort = fakePort();
    missingBridge(missingPort.port);
    missingPort.send(execute({ definition: multipartDef }));
    await vi.waitFor(() => expect(missingPort.raw.disconnect).toHaveBeenCalled());
    expect(missingCtx.prompt.request).not.toHaveBeenCalled();
    expect(JSON.stringify(missingPort.posted)).toContain('missing_file');

    const okBase = setup({ store: withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1) });
    const okBridge = createExecuteBridge(createBrowserExecuteDeps({
      origin, access: okBase.access, approvals: okBase.approvals, prompt: okBase.prompt, secrets: createSecretStorage(fakeArea() as never),
    }));
    const okPort = fakePort();
    okBridge(okPort.port);
    okPort.send(execute({
      definition: multipartDef,
      attachments: [{ partIndex: 1, fileName: 'doc.txt', contentType: 'text/plain', size: 5, dataBase64: btoa('hello') }],
    }));
    await vi.waitFor(() => expect(okPort.raw.disconnect).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledOnce();
    const preview = okPort.posted.find((m) => m.event?.type === 'preview_chunk')?.event.data.text;
    expect(JSON.parse(preview)).toEqual({ note: 'hi', name: 'doc.txt', size: 5 });

    const getCtx = setup();
    const getBridge = createExecuteBridge(createBrowserExecuteDeps({
      origin, access: getCtx.access, approvals: getCtx.approvals, prompt: getCtx.prompt, secrets: createSecretStorage(fakeArea() as never),
    }));
    const getPort = fakePort();
    getBridge(getPort.port);
    getPort.send(execute({
      definition: { ...definition, method: 'GET', body: { kind: 'binary', fileRef: 'doc.txt' } },
      attachments: [{ partIndex: 0, fileName: 'doc.txt', contentType: 'text/plain', size: 5, dataBase64: btoa('hello') }],
    }));
    await vi.waitFor(() => expect(getPort.raw.disconnect).toHaveBeenCalled());
    expect(getCtx.prompt.request).not.toHaveBeenCalled();
    expect(JSON.stringify(getPort.posted)).toContain('invalid_body');
  });

  it('does not use a token stored for another account, workspace or API', async () => {
    const { calls } = await run({ cached: true, auth: oauth({ scopes: 'write' }) });
    expect(calls.map((c) => c.url)).toEqual([`${IDP}/oauth/token`, `${API}/items`]);
  });

  it('refuses a request outside allowedHosts with host_not_allowed before prompting for destination approval', async () => {
    const ctx = setup();
    const bridge = createExecuteBridge(createBrowserExecuteDeps({
      origin, access: ctx.access, approvals: ctx.approvals, prompt: ctx.prompt, secrets: createSecretStorage(fakeArea() as never),
    }));
    const port = fakePort();
    bridge(port.port);
    port.send(execute({
      definition: { ...definition, url: 'https://blocked.example.test/items' },
      allowedHosts: ['api.staging.example.test'],
    }));
    await vi.waitFor(() => expect(port.raw.disconnect).toHaveBeenCalled());
    expect(ctx.prompt.request).not.toHaveBeenCalled();
    expect(JSON.stringify(port.posted)).toContain('host_not_allowed');
  });
});

describe('execute bridge: the Computer runner', () => {
  const approved = () => withApproval({ v: 1, items: [] }, userId, 'https://api.test', 1);

  function withCompanion(opts: { store?: ApprovalStore; outcome?: ApprovalOutcome } = {}) {
    const base = setup({ store: opts.store ?? approved(), ...(opts.outcome ? { outcome: opts.outcome } : {}) });
    const companionExecute = vi.fn(async (_request: unknown, sink: { emit(e: ExecutionEvent): void }) => {
      sink.emit({ executionId, seq: 1, type: 'accepted', data: {} });
      sink.emit({ executionId, seq: 2, type: 'completed', data: { outcome: 'response', status: 200, truncated: false } });
    });
    const onConnect = createExecuteBridge({
      origin, access: base.access, approvals: base.approvals, prompt: base.prompt, createRunner: base.createRunner,
      companion: { execute: companionExecute as never },
    });
    return { ...base, onConnect, companionExecute };
  }

  it('forwards an approved request to the companion with the origins this extension approved', async () => {
    const { onConnect, companionExecute, createRunner } = withCompanion();
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ runner: 'companion', environmentId: 'env-7' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(createRunner).not.toHaveBeenCalled();
    expect(companionExecute).toHaveBeenCalledOnce();
    const [request] = companionExecute.mock.calls[0] as unknown as [{ protocol: number; environmentId: string; approvedOrigins: string[] }];
    expect(request).toMatchObject({ protocol: 1, environmentId: 'env-7', approvedOrigins: ['https://api.test'] });
    expect(p.posted.map((m) => m.event?.type)).toEqual(['accepted', 'completed']);
  });

  it('still asks the person to approve a new destination, and refuses when they say no', async () => {
    const { onConnect, companionExecute, prompt } = withCompanion({ store: { v: 1, items: [] }, outcome: 'denied' });
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ runner: 'companion' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(prompt.request).toHaveBeenCalled();
    expect(companionExecute).not.toHaveBeenCalled();
    expect(p.posted.at(-1)).toEqual(refused('approval_denied'));
  });

  it('refuses when this build has no companion, instead of sending from the browser', async () => {
    const { onConnect, createRunner } = setup({ store: approved() });
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ runner: 'companion' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(createRunner).not.toHaveBeenCalled();
    expect(p.posted).toEqual([refused('incompatible')]);
  });

  it('lets a request that cannot be compiled fail the usual way, without reaching the companion', async () => {
    const { onConnect, companionExecute, createRunner } = withCompanion();
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ runner: 'companion', definition: { ...definition, url: 'not a url' } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(companionExecute).not.toHaveBeenCalled();
    expect(createRunner).toHaveBeenCalledWith([], undefined);
  });

  it('stops the companion when the Console cancels', async () => {
    const base = withCompanion();
    let signal: AbortSignal | undefined;
    const onConnect = createExecuteBridge({
      origin, access: base.access, approvals: base.approvals, prompt: base.prompt, createRunner: base.createRunner,
      companion: { execute: (async (_request: unknown, _sink: unknown, s: AbortSignal) => { signal = s; await new Promise(() => undefined); }) as never },
    });
    const p = fakePort();
    onConnect(p.port);
    p.send(execute({ runner: 'companion' }));
    await vi.advanceTimersByTimeAsync(0);
    p.send({ type: 'BHRAMASTRA_WORKBENCH_CANCEL', version: 1, executionId });
    expect(signal?.aborted).toBe(true);
  });
});
