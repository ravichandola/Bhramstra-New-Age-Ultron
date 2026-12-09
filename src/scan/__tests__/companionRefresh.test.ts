import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'bhramastra:scanCompanionSettings';
const OLD_URL = 'http://127.0.0.1:5001';
const NEW_URL = 'http://127.0.0.1:5002';
const sender = { id: 'test-ext-id', url: 'chrome-extension://test-ext-id/sidepanel.html' } as chrome.runtime.MessageSender;
const suiteRequest = { type: 'BHRAMASTRA_SCAN_SUITE_START', payload: { suiteId: 's', items: [{ testCase: { id: 'a' } }] } };

type Native = ReturnType<typeof vi.fn>;
let stored: Record<string, unknown>;
let native: Native;
let fetchMock: ReturnType<typeof vi.fn>;

function stubChrome(withNative = true) {
  stored = { [KEY]: { baseUrl: OLD_URL, pairingToken: 'old-token' } };
  native = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { id: 'test-ext-id', getURL: (p: string) => `chrome-extension://test-ext-id/${p}`, ...(withNative ? { sendNativeMessage: native } : {}) },
    storage: {
      local: {
        setAccessLevel: vi.fn().mockResolvedValue(undefined),
        get: vi.fn(async () => stored),
        set: vi.fn(async (value: Record<string, unknown>) => { Object.assign(stored, value); }),
      },
    },
  });
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function startSuite() {
  const { handleScanRuntimeMessage } = await import('../extensionWorker');
  return new Promise<Record<string, unknown>>((resolve) => {
    handleScanRuntimeMessage(suiteRequest, sender, (res) => resolve(res as unknown as Record<string, unknown>));
  });
}

describe('replacing a companion that is older than the build', () => {
  beforeEach(() => {
    vi.resetModules();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks the native host to refresh before the first call, and uses the new companion it started', async () => {
    stubChrome();
    native.mockResolvedValueOnce({ ok: true, restarted: true, previousBaseUrl: OLD_URL, baseUrl: NEW_URL, pairingToken: 'new-token' });
    fetchMock.mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    const res = await startSuite();
    expect(native).toHaveBeenCalledWith('com.bhramastra.companion', expect.objectContaining({ action: 'refresh_if_stale' }));
    expect(stored[KEY]).toEqual({ baseUrl: NEW_URL, pairingToken: 'new-token' });
    expect(fetchMock.mock.calls[0]![0]).toBe(`${NEW_URL}/v1/suites`);
    expect((fetchMock.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ Authorization: 'Bearer new-token' });
    expect(res).toMatchObject({ ok: true, suiteRun: { runId: 'run-12345678' } });
  });

  it('does not touch a companion address that was not the one replaced', async () => {
    stubChrome();
    stored[KEY] = { baseUrl: 'http://127.0.0.1:7000', pairingToken: 'manual-token' };
    native.mockResolvedValueOnce({ ok: true, restarted: true, previousBaseUrl: OLD_URL, baseUrl: NEW_URL, pairingToken: 'new-token' });
    fetchMock.mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    await startSuite();
    expect(stored[KEY]).toEqual({ baseUrl: 'http://127.0.0.1:7000', pairingToken: 'manual-token' });
    expect(fetchMock.mock.calls[0]![0]).toBe('http://127.0.0.1:7000/v1/suites');
  });

  it('leaves the settings alone when nothing was replaced, and checks at most every half minute', async () => {
    stubChrome();
    native.mockResolvedValue({ ok: true, restarted: false });
    fetchMock.mockImplementation(async () => json(202, { runId: 'run-12345678', tests: [] }));
    await startSuite();
    await startSuite();
    expect(native).toHaveBeenCalledTimes(1);
    expect(stored[KEY]).toEqual({ baseUrl: OLD_URL, pairingToken: 'old-token' });
  });

  it('on a 404 refreshes once more, retries, and says the companion is outdated if it still does not know the route', async () => {
    stubChrome();
    native.mockResolvedValue({ ok: true, restarted: false });
    fetchMock.mockImplementation(async () => json(404, { error: 'Not found' }));
    const res = await startSuite();
    expect(native).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ ok: false, code: 'companion_outdated' });
    expect(String(res.error)).toContain('pnpm run build:server');
    expect(String(res.error)).not.toContain('Not found');
  });

  it('recovers from a 404 when the refresh replaced the companion', async () => {
    stubChrome();
    native.mockResolvedValueOnce({ ok: true, restarted: false }).mockResolvedValueOnce({ ok: true, restarted: true, previousBaseUrl: OLD_URL, baseUrl: NEW_URL, pairingToken: 'new-token' });
    fetchMock.mockResolvedValueOnce(json(404, { error: 'Not found' })).mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    const res = await startSuite();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([`${OLD_URL}/v1/suites`, `${NEW_URL}/v1/suites`]);
    expect(res).toMatchObject({ ok: true });
  });

  it('works without a native host', async () => {
    stubChrome(false);
    fetchMock.mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    expect(await startSuite()).toMatchObject({ ok: true });
  });

  it('survives a native host that does not know the request', async () => {
    stubChrome();
    native.mockRejectedValue(new Error('Unsupported native host action.'));
    fetchMock.mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    expect(await startSuite()).toMatchObject({ ok: true });
  });
});
