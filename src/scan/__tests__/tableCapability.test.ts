import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'bhramastra:scanCompanionSettings';
const BASE = 'http://127.0.0.1:5001';
const sender = { id: 'test-ext-id', url: 'chrome-extension://test-ext-id/sidepanel.html' } as chrome.runtime.MessageSender;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const suiteWith = (assertion: string) => ({ type: 'BHRAMASTRA_SCAN_SUITE_START', payload: { suiteId: 's', items: [{ testCase: { id: 'a', steps: [{ assertion }] } }] } });
const replayWith = (kind: string) => ({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session: {}, actions: [], checkpoints: [{ kind }] } });

let fetchMock: ReturnType<typeof vi.fn>;

async function send(message: unknown) {
  const { handleScanRuntimeMessage } = await import('../extensionWorker');
  return new Promise<Record<string, unknown>>((resolve) => {
    handleScanRuntimeMessage(message, sender, (res) => resolve(res as unknown as Record<string, unknown>));
  });
}

describe('table checks need a companion that supports them', () => {
  beforeEach(() => {
    vi.resetModules();
    const stored: Record<string, unknown> = { [KEY]: { baseUrl: BASE, pairingToken: 't' } };
    vi.stubGlobal('chrome', {
      runtime: { id: 'test-ext-id', getURL: (p: string) => `chrome-extension://test-ext-id/${p}` },
      storage: { local: { setAccessLevel: vi.fn().mockResolvedValue(undefined), get: vi.fn(async () => stored), set: vi.fn() } },
    });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('refuses a suite with a table step when health lacks the capability, and starts nothing', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, protocolVersion: 1 }));
    const res = await send(suiteWith('table'));
    expect(res).toMatchObject({ ok: false, code: 'companion_outdated', error: 'Update the companion to run table checks' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${BASE}/v1/health`);
  });

  it('refuses a replay with a table checkpoint on an older companion', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['other'] }));
    const res = await send(replayWith('table'));
    expect(res).toMatchObject({ ok: false, code: 'companion_outdated' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('goes ahead when the companion lists table-checks', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['table-checks'] }));
    fetchMock.mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    const res = await send(suiteWith('table'));
    expect(res).toMatchObject({ ok: true, suiteRun: { runId: 'run-12345678' } });
    expect(String(fetchMock.mock.calls[1]![0])).toBe(`${BASE}/v1/suites`);
  });

  it('starts a companion that is not running and checks it again before sending the replay', async () => {
    const sendNativeMessage = vi.fn().mockResolvedValue({ ok: true, baseUrl: BASE, pairingToken: 't2' });
    (chrome.runtime as unknown as Record<string, unknown>).sendNativeMessage = sendNativeMessage;
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, protocolVersion: 1 }));
    const res = await send(replayWith('table'));
    expect(res).toMatchObject({ ok: false, code: 'companion_outdated' });
    expect(sendNativeMessage).toHaveBeenCalled();
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).not.toContain(`${BASE}/v1/replays`);
  });

  it('refuses a table replay when the companion cannot be reached or started', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const res = await send(replayWith('table'));
    expect(res).toMatchObject({ ok: false, code: 'companion_unavailable' });
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).not.toContain(`${BASE}/v1/replays`);
  });

  it('does not ask for health when nothing in the run is a table check', async () => {
    fetchMock.mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    await send(suiteWith('visible'));
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${BASE}/v1/suites`);
  });

  it('refuses a replay with a gesture on a companion that lacks pointer-gestures', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['table-checks'] }));
    const res = await send({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session: {}, actions: [{ kind: 'click', gesture: { type: 'path' } }], checkpoints: [] } });
    expect(res).toMatchObject({ ok: false, code: 'companion_outdated', error: 'Update the companion to replay canvas gestures' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('refuses a replay with a closed-component step on a companion without closed-shadow', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['table-checks'] }));
    const res = await send({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session: {}, actions: [{ locator: { closedShadow: true } }], checkpoints: [] } });
    expect(res).toMatchObject({ ok: false, code: 'companion_outdated', error: 'Update the companion to replay steps inside closed components' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('goes ahead when the companion lists closed-shadow', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['table-checks', 'closed-shadow'] }));
    fetchMock.mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    await send({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session: {}, actions: [{ locator: { closedShadow: true } }], checkpoints: [] } });
    expect(String(fetchMock.mock.calls[1]![0])).not.toBe(`${BASE}/v1/health`);
  });
});

describe('PDF checks need a companion that supports them', () => {
  const suitePdf = { type: 'BHRAMASTRA_SCAN_SUITE_START', payload: { suiteId: 's', items: [{ testCase: { id: 'a', steps: [{ assertion: 'pdf' }] } }] } };
  const replayPdf = { type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session: {}, actions: [], checkpoints: [{ kind: 'pdf' }] } };

  beforeEach(() => {
    vi.resetModules();
    const stored: Record<string, unknown> = { [KEY]: { baseUrl: BASE, pairingToken: 't' } };
    vi.stubGlobal('chrome', {
      runtime: { id: 'test-ext-id', getURL: (p: string) => `chrome-extension://test-ext-id/${p}` },
      storage: { local: { setAccessLevel: vi.fn().mockResolvedValue(undefined), get: vi.fn(async () => stored), set: vi.fn() } },
    });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('refuses a suite with a PDF step when only table checks are listed', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['table-checks'] }));
    const res = await send(suitePdf);
    expect(res).toMatchObject({ ok: false, code: 'companion_outdated', error: 'Update the companion to run PDF checks' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses a replay with a PDF checkpoint on an older companion', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    expect(await send(replayPdf)).toMatchObject({ ok: false, code: 'companion_outdated' });
  });

  it('goes ahead when the companion lists pdf-checks', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['table-checks', 'pdf-checks'] }));
    fetchMock.mockResolvedValueOnce(json(202, { runId: 'run-12345678', tests: [] }));
    expect(await send(suitePdf)).toMatchObject({ ok: true });
  });
});
