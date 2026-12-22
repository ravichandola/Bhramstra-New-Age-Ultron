import { describe, expect, it, vi } from 'vitest';
import { configuredWorkbenchExtensionId, createChromeWorkbenchConnection } from './chromeConnection';

const id = 'abcdefghijklmnopabcdefghijklmnop';
const user = '3edbca4d-3b8f-45f5-8920-aa8d4b3b68b2';
const workspace = '01ba5783-3326-4d0f-9bb7-9fb393aa0c2f';
const ready = { type: 'BHRAMASTRA_WORKBENCH_HELLO_RESULT', version: 1, status: 'ready' };

describe('Chrome Workbench connection', () => {
  it('accepts only an explicit valid ID or an ID on the official storefront', () => {
    expect(configuredWorkbenchExtensionId(id, null)).toBe(id);
    expect(configuredWorkbenchExtensionId(undefined, `https://chromewebstore.google.com/detail/bhramastra/${id}`)).toBe(id);
    expect(configuredWorkbenchExtensionId('invalid', `https://chromewebstore.google.com/detail/${id}`)).toBeNull();
    expect(configuredWorkbenchExtensionId(undefined, `https://example.test/detail/${id}`)).toBeNull();
    expect(configuredWorkbenchExtensionId(undefined, `https://chromewebstore.google.com.example.test/detail/${id}`)).toBeNull();
  });

  it('sends only a versioned hello and accepts a valid status', async () => {
    const sendMessage = vi.fn((_id, _request, reply) => reply(ready));
    const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage }));
    expect(await bridge.check(user, workspace)).toBe('ready');
    expect(sendMessage).toHaveBeenCalledWith(id, {
      type: 'BHRAMASTRA_WORKBENCH_HELLO', version: 1, userId: user, workspaceId: workspace,
    }, expect.any(Function));
  });

  it('handles absent Chrome runtime, Chrome errors and incompatible replies', async () => {
    expect(await createChromeWorkbenchConnection(id, () => undefined).check(user, workspace)).toBe('unavailable');
    const sendMessage = vi.fn((_id, _request, reply) => reply(ready));
    const rejected = createChromeWorkbenchConnection(id, () => ({ sendMessage, lastError: { message: 'No receiver' } }));
    expect(await rejected.check(user, workspace)).toBe('unavailable');
    sendMessage.mockImplementation((_id, _request, reply) => reply({ ...ready, version: 2 }));
    expect(await createChromeWorkbenchConnection(id, () => ({ sendMessage })).check(user, workspace)).toBe('incompatible');
  });

  it('times out when the extension does not answer', async () => {
    vi.useFakeTimers();
    try {
      const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage: vi.fn() }));
      const pending = bridge.check(user, workspace);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await pending).toBe('unavailable');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Chrome Workbench connection: secrets', () => {
  const origin = 'https://api.test';
  const statusReply = (set: string[], status = 'ready') => ({ type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS_RESULT', version: 1, status, set });
  const setupReply = (status: string) => ({ type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP_RESULT', version: 1, status });
  const ask = { userId: user, workspaceId: workspace, origin, names: ['token', 'api_key'] };

  it('asks which secrets are set, with names and an address only, and returns the names that are set', async () => {
    const sendMessage = vi.fn((_id, _request, reply) => reply(statusReply(['token'])));
    const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage }));
    expect(await bridge.secretStatus(ask)).toEqual({ status: 'ready', set: ['token'] });
    expect(sendMessage).toHaveBeenCalledWith(id, {
      type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS', version: 1, userId: user, workspaceId: workspace, origin, names: ['token', 'api_key'],
    }, expect.any(Function));
  });

  it('ignores a name the extension reports that was not asked about', async () => {
    const sendMessage = vi.fn((_id, _request, reply) => reply(statusReply(['token', 'password'])));
    expect(await createChromeWorkbenchConnection(id, () => ({ sendMessage })).secretStatus(ask)).toEqual({ status: 'ready', set: ['token'] });
  });

  it('passes on an access status from the extension', async () => {
    const sendMessage = vi.fn((_id, _request, reply) => reply(statusReply([], 'account_mismatch')));
    expect(await createChromeWorkbenchConnection(id, () => ({ sendMessage })).secretStatus(ask)).toEqual({ status: 'account_mismatch', set: [] });
  });

  it('reads no answer, a Chrome error or a reply of another shape as an extension without secrets', async () => {
    const none = vi.fn((_id, _request, reply) => reply(undefined));
    expect((await createChromeWorkbenchConnection(id, () => ({ sendMessage: none })).secretStatus(ask)).status).toBe('incompatible');
    const error = vi.fn((_id, _request, reply) => reply(statusReply([])));
    expect((await createChromeWorkbenchConnection(id, () => ({ sendMessage: error, lastError: { message: 'closed' } })).secretStatus(ask)).status).toBe('incompatible');
    const odd = vi.fn((_id, _request, reply) => reply({ type: 'other' }));
    expect((await createChromeWorkbenchConnection(id, () => ({ sendMessage: odd })).secretStatus(ask)).status).toBe('incompatible');
  });

  it('says unavailable when Chrome has no runtime, the call throws, or nothing answers in time', async () => {
    expect((await createChromeWorkbenchConnection(id, () => undefined).secretStatus(ask)).status).toBe('unavailable');
    const throws = vi.fn(() => { throw new Error('boom'); });
    expect((await createChromeWorkbenchConnection(id, () => ({ sendMessage: throws })).secretStatus(ask)).status).toBe('unavailable');
    vi.useFakeTimers();
    try {
      const pending = createChromeWorkbenchConnection(id, () => ({ sendMessage: vi.fn() })).secretStatus(ask);
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await pending).status).toBe('unavailable');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not send a question that is not valid', async () => {
    const sendMessage = vi.fn();
    const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage }));
    expect((await bridge.secretStatus({ ...ask, names: [] })).status).toBe('check_failed');
    expect((await bridge.secretStatus({ ...ask, origin: 'https://api.test/x' })).status).toBe('check_failed');
    expect(await bridge.openSecretSetup({ userId: user, workspaceId: workspace, origin, name: 'Token' })).toBe('check_failed');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('opens the secret window, and passes on busy, an access status or an old extension', async () => {
    const input = { userId: user, workspaceId: workspace, origin, name: 'token' };
    const sendMessage = vi.fn((_id, _request, reply) => reply(setupReply('opened')));
    const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage }));
    expect(await bridge.openSecretSetup(input)).toBe('opened');
    expect(sendMessage).toHaveBeenCalledWith(id, {
      type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP', version: 1, userId: user, workspaceId: workspace, origin, name: 'token',
    }, expect.any(Function));
    sendMessage.mockImplementation((_id, _request, reply) => reply(setupReply('busy')));
    expect(await bridge.openSecretSetup(input)).toBe('busy');
    sendMessage.mockImplementation((_id, _request, reply) => reply(setupReply('sign_in_required')));
    expect(await bridge.openSecretSetup(input)).toBe('sign_in_required');
    sendMessage.mockImplementation((_id, _request, reply) => reply(undefined));
    expect(await bridge.openSecretSetup(input)).toBe('incompatible');
  });
});


describe('Chrome Workbench connection: OAuth 2.0', () => {
  const origin = 'https://api.test';
  const oauth = {
    grant: 'client_credentials', tokenUrl: 'https://auth.test/token', authUrl: '', clientId: 'c', scopes: 'read', audience: '',
    clientAuth: 'basic', clientSecret: { secret: 'client_secret' },
  } as const;
  const input = { userId: user, workspaceId: workspace, origin, oauth };
  const reply = (type: string, rest: object) => ({ type: `BHRAMASTRA_WORKBENCH_OAUTH_${type}_RESULT`, version: 1, ...rest });

  it('asks for the token status with settings only and returns the state', async () => {
    const sendMessage = vi.fn((_id, _request, answer) => answer(reply('STATUS', { status: 'ready', token: 'valid', expiresAt: 5, scope: 'read' })));
    const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage }));
    expect(await bridge.oauthStatus(input)).toEqual({ status: 'ready', token: 'valid', expiresAt: 5, scope: 'read' });
    expect(sendMessage).toHaveBeenCalledWith(id, {
      type: 'BHRAMASTRA_WORKBENCH_OAUTH_STATUS', version: 1, userId: user, workspaceId: workspace, origin, oauth,
    }, expect.any(Function));
  });

  it('reports an old extension or none as a status, and refuses settings that are not valid without sending', async () => {
    const sendMessage = vi.fn((_id, _request, answer) => answer(undefined));
    const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage }));
    expect(await bridge.oauthStatus(input)).toEqual({ status: 'incompatible', token: 'none', expiresAt: null });
    sendMessage.mockClear();
    expect((await bridge.oauthStatus({ ...input, oauth: { ...oauth, clientId: '' } })).status).toBe('invalid_settings');
    expect(await bridge.oauthStart({ ...input, oauth: { ...oauth, clientId: '' } })).toEqual({ status: 'invalid_settings' });
    expect(await bridge.oauthClear({ ...input, oauth: { ...oauth, clientId: '' } })).toBe('invalid_settings');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('starts, passing on a failure name, and clears', async () => {
    const sendMessage = vi.fn((_id, _request, answer) => answer(reply('START', { status: 'oauth_token_failed', name: 'invalid_client' })));
    const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage }));
    expect(await bridge.oauthStart(input)).toEqual({ status: 'oauth_token_failed', name: 'invalid_client' });
    sendMessage.mockImplementation((_id, _request, answer) => answer(reply('START', { status: 'opened' })));
    expect(await bridge.oauthStart(input)).toEqual({ status: 'opened' });
    sendMessage.mockImplementation((_id, _request, answer) => answer(reply('CLEAR', { status: 'ready' })));
    expect(await bridge.oauthClear(input)).toBe('ready');
  });

  it('gives Get token more time than a status question', async () => {
    vi.useFakeTimers();
    try {
      const bridge = createChromeWorkbenchConnection(id, () => ({ sendMessage: vi.fn() }));
      const status = bridge.oauthStatus(input);
      const start = bridge.oauthStart(input);
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await status).status).toBe('unavailable');
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await start).toEqual({ status: 'unavailable' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Chrome Workbench connection: runners', () => {
  const caps = {
    runner: 'companion', protocol: 1, forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true, http2: true,
    maxBodyBytes: 100, privateNetwork: true, cookieHeader: true, rawCapture: false, concurrentSends: false,
  };
  const reply = { type: 'BHRAMASTRA_WORKBENCH_RUNNERS_RESULT', version: 1, runners: [{ runner: 'browser', state: 'ready' }, { runner: 'companion', state: 'ready', capabilities: caps, keyring: 'unavailable' }] };

  it('asks for the runner list with a versioned message that carries no account data', async () => {
    const sendMessage = vi.fn((_id, _request, answer) => answer(reply));
    const list = await createChromeWorkbenchConnection(id, () => ({ sendMessage })).runners!();
    expect(sendMessage).toHaveBeenCalledWith(id, { type: 'BHRAMASTRA_WORKBENCH_RUNNERS', version: 1 }, expect.any(Function));
    expect(list).toEqual(reply.runners.map((r) => ({ ...r, ...(r.runner === 'companion' ? { capabilities: expect.objectContaining({ runner: 'companion' }) } : {}) })));
  });

  it.each([
    ['no answer', (_id: string, _request: unknown, answer: (r?: unknown) => void) => answer(undefined)],
    ['an answer of another shape', (_id: string, _request: unknown, answer: (r?: unknown) => void) => answer({ type: 'x' })],
    ['a throw', () => { throw new Error('closed'); }],
  ])('is unavailable on %s, as an extension from before runners', async (_name, send) => {
    expect(await createChromeWorkbenchConnection(id, () => ({ sendMessage: vi.fn(send) as never })).runners!()).toBe('unavailable');
  });
});
