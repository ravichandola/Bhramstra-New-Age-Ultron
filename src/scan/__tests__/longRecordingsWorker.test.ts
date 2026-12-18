import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'bhramastra:scanCompanionSettings';
const BASE = 'http://127.0.0.1:5001';
const sender = { id: 'test-ext-id', url: 'chrome-extension://test-ext-id/sidepanel.html' } as chrome.runtime.MessageSender;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const longReplay = (n = 501) => ({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session: {}, actions: Array.from({ length: n }, () => ({})), checkpoints: [] } });

let fetchMock: ReturnType<typeof vi.fn>;

async function send(message: unknown) {
  const { handleScanRuntimeMessage } = await import('../extensionWorker');
  return new Promise<Record<string, unknown>>((resolve) => {
    handleScanRuntimeMessage(message, sender, (res) => resolve(res as unknown as Record<string, unknown>));
  });
}

describe('long test cases', () => {
  beforeEach(async () => {
    vi.resetModules();
    const stored: Record<string, unknown> = { [KEY]: { baseUrl: BASE, pairingToken: 't' } };
    vi.stubGlobal('chrome', {
      runtime: { id: 'test-ext-id', getURL: (p: string) => `chrome-extension://test-ext-id/${p}` },
      storage: {
        local: { setAccessLevel: vi.fn().mockResolvedValue(undefined), get: vi.fn(async () => stored), set: vi.fn() },
      },
    });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await import('../extensionWorker');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses a replay past 500 steps on a companion without the capability, and sends nothing', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['table-checks'] }));
    const res = await send(longReplay());
    expect(res).toMatchObject({ ok: false, code: 'companion_outdated', error: 'Update the companion to run long test cases' });
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).not.toContain(`${BASE}/v1/replays`);
  });

  it('does not ask for health for a replay of 500 steps or fewer', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { passed: true, durationMs: 1, steps: [] }));
    await send(longReplay(500));
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${BASE}/v1/replays`);
  });

  it('starts a long replay as a job, with the header only this worker sends, and answers at once', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['long-recordings'] }));
    fetchMock.mockResolvedValueOnce(json(202, { jobId: 'job-1' }));
    expect(await send(longReplay())).toMatchObject({ ok: true, replayJobId: 'job-1' });
    const post = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/v1/replays'))!;
    expect((post[1] as RequestInit).headers).toMatchObject({ 'X-Bhramastra-Replay-Async': '1' });
  });

  it('answers each look at a job on its own: still running, then done', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { status: 'running' }));
    fetchMock.mockResolvedValueOnce(json(200, { status: 'done', result: { passed: true, durationMs: 9, steps: [] } }));
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: 'job-1' })).toMatchObject({ ok: true, replayJobId: 'job-1' });
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: 'job-1' })).toMatchObject({ ok: true, replay: { passed: true, jobId: 'job-1' } });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${BASE}/v1/replays/job-1`);
  });

  it('says the replay was interrupted when the companion no longer knows the job', async () => {
    fetchMock.mockResolvedValueOnce(json(404, { error: 'Replay was interrupted' }));
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: 'job-1' })).toMatchObject({ ok: false, error: 'Replay was interrupted' });
  });

  it('reports a job that failed, and a companion that cannot be reached', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { status: 'failed', error: 'Replay runner failed unexpectedly.' }));
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: 'j' })).toMatchObject({ ok: false, error: 'Replay runner failed unexpectedly.' });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: 'j' })).toMatchObject({ ok: false, code: 'companion_unavailable' });
  });

  it('cancels a job with DELETE', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'job-1' })).toMatchObject({ ok: true });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: 'DELETE' });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${BASE}/v1/replays/job-1`);
  });

  it('ignores a job id that is not an id', async () => {
    const res = await send({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: '../x' });
    expect(res).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
