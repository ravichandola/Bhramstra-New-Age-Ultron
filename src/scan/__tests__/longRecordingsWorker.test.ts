import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'bhramastra:scanCompanionSettings';
const BASE = 'http://127.0.0.1:5001';
const sender = { id: 'test-ext-id', url: 'chrome-extension://test-ext-id/sidepanel.html' } as chrome.runtime.MessageSender;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const longReplay = (n = 501) => ({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session: {}, actions: Array.from({ length: n }, () => ({})), checkpoints: [] } });

let fetchMock: ReturnType<typeof vi.fn>;
let session: Record<string, unknown>;

async function send(message: unknown) {
  const { handleScanRuntimeMessage } = await import('../extensionWorker');
  return new Promise<Record<string, unknown>>((resolve) => {
    handleScanRuntimeMessage(message, sender, (res) => resolve(res as unknown as Record<string, unknown>));
  });
}

describe('long test cases', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    session = {};
    const stored: Record<string, unknown> = { [KEY]: { baseUrl: BASE, pairingToken: 't' } };
    vi.stubGlobal('chrome', {
      runtime: { id: 'test-ext-id', getURL: (p: string) => `chrome-extension://test-ext-id/${p}` },
      storage: {
        local: { setAccessLevel: vi.fn().mockResolvedValue(undefined), get: vi.fn(async () => stored), set: vi.fn() },
        session: {
          get: vi.fn(async (k: string) => ({ [k]: session[k] })),
          set: vi.fn(async (o: Record<string, unknown>) => { Object.assign(session, o); }),
          remove: vi.fn(async (k: string) => { delete session[k]; }),
        },
      },
    });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await import('../extensionWorker');
  });
  afterEach(() => {
    vi.useRealTimers();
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

  it('polls a replay job until it is done, keeping the job id in session storage meanwhile', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['long-recordings'] }));
    fetchMock.mockResolvedValueOnce(json(202, { jobId: 'job-1' }));
    fetchMock.mockResolvedValueOnce(json(200, { status: 'running' }));
    fetchMock.mockResolvedValueOnce(json(200, { status: 'done', result: { passed: true, durationMs: 9, steps: [] } }));
    const pending = send(longReplay());
    await vi.advanceTimersByTimeAsync(1000);
    expect(session['bhramastra:replayJob']).toBe('job-1');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await pending).toMatchObject({ ok: true, replay: { passed: true, jobId: 'job-1' } });
    expect(session['bhramastra:replayJob']).toBeUndefined();
  });

  it('says the replay was interrupted when the companion no longer knows the job', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, capabilities: ['long-recordings'] }));
    fetchMock.mockResolvedValueOnce(json(202, { jobId: 'job-1' }));
    fetchMock.mockResolvedValueOnce(json(404, { error: 'Replay was interrupted' }));
    const res = await send(longReplay());
    expect(res).toMatchObject({ ok: false, error: 'Replay was interrupted' });
  });

  it('carries on with a stored job after the worker restarted, and has nothing to resume otherwise', async () => {
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_RESUME' })).toMatchObject({ ok: false });
    session['bhramastra:replayJob'] = 'job-2';
    fetchMock.mockResolvedValueOnce(json(200, { status: 'done', result: { passed: false, durationMs: 3, steps: [], error: 'x' } }));
    const res = await send({ type: 'BHRAMASTRA_SCAN_REPLAY_RESUME' });
    expect(res).toMatchObject({ ok: true, replay: { passed: false, jobId: 'job-2' } });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${BASE}/v1/replays/job-2`);
  });
});
