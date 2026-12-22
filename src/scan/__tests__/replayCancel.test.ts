import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'bhramastra:scanCompanionSettings';
const BASE = 'http://127.0.0.1:5001';
const sender = { id: 'test-ext-id', url: 'chrome-extension://test-ext-id/sidepanel.html' } as chrome.runtime.MessageSender;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const replay = (requestId: string) => ({ type: 'BHRAMASTRA_SCAN_REPLAY', requestId, payload: { session: {}, actions: [{}], checkpoints: [] } });

let fetchMock: ReturnType<typeof vi.fn>;
let sendNativeMessage: ReturnType<typeof vi.fn>;

async function send(message: unknown) {
  const { handleScanRuntimeMessage } = await import('../extensionWorker');
  return new Promise<Record<string, unknown>>((resolve) => {
    handleScanRuntimeMessage(message, sender, (res) => resolve(res as unknown as Record<string, unknown>));
  });
}

/** A companion that holds the replay request open until it is aborted: an older one answering a short replay inline. */
function holdUntilAborted() {
  return (_url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });
}

const calls = () => fetchMock.mock.calls.map((c) => `${(c[1] as RequestInit | undefined)?.method ?? 'GET'} ${String(c[0]).replace(BASE, '')}`);

describe('cancelling a replay in the worker', () => {
  beforeEach(async () => {
    vi.resetModules();
    const stored: Record<string, unknown> = { [KEY]: { baseUrl: BASE, pairingToken: 't' } };
    sendNativeMessage = vi.fn();
    vi.stubGlobal('chrome', {
      runtime: { id: 'test-ext-id', getURL: (p: string) => `chrome-extension://test-ext-id/${p}`, sendNativeMessage },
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

  it('aborts the replay request it is sending, and tells the companion to stop the job named after it', async () => {
    fetchMock.mockImplementationOnce(holdUntilAborted());
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    const pending = send(replay('req-1'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'req-1' })).toMatchObject({ ok: true });

    expect(await pending).toMatchObject({ ok: false, code: 'replay_cancelled', error: expect.stringContaining('Replay cancelled') });
    expect((fetchMock.mock.calls[0]![1] as RequestInit).signal?.aborted).toBe(true);
    expect(calls()).toEqual(['POST /v1/replays', 'DELETE /v1/replays/req-1']);
  });

  it('names the replay after the panel request, so the companion can stop it before its answer comes', async () => {
    fetchMock.mockResolvedValueOnce(json(202, { jobId: 'req-5' }));
    expect(await send(replay('req-5'))).toMatchObject({ ok: true, replayJobId: 'req-5' });
    expect((fetchMock.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ 'X-Bhramastra-Replay-Async': '1', 'X-Bhramastra-Replay-Id': 'req-5' });
  });

  it('stops a running job by its id', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'job-7', requestId: 'req-7' })).toMatchObject({ ok: true });
    expect(calls()).toEqual(['DELETE /v1/replays/job-7']);
  });

  it('does not start the companion through the native host after a cancelled request', async () => {
    fetchMock.mockImplementationOnce(holdUntilAborted());
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    const pending = send(replay('req-2'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'req-2' });

    await pending;

    expect(sendNativeMessage).not.toHaveBeenCalled();
    expect(calls()).toEqual(['POST /v1/replays', 'DELETE /v1/replays/req-2']);
  });

  it('stops the job of a long replay whose answer was already on its way when Cancel was pressed', async () => {
    let answer!: (res: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    const pending = send(replay('req-3'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    // The headers arrived first; Cancel comes while the body is read.
    const replayCall = fetchMock.mock.calls[0]![1] as RequestInit;
    answer(new Response(new ReadableStream({
      start(controller) {
        void send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'req-3' }).then(() => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ jobId: 'job-9' })));
          controller.close();
        });
      },
    }), { status: 202 }));

    expect(await pending).toMatchObject({ ok: false, code: 'replay_cancelled' });
    expect(replayCall.signal?.aborted).toBe(false);
    expect(calls()).toEqual(['POST /v1/replays', 'DELETE /v1/replays/req-3', 'DELETE /v1/replays/job-9']);
  });

  it('passes on a Cancel for a replay it is not sending, as its request may still be on its way', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'gone' })).toMatchObject({ ok: true });
    expect(calls()).toEqual(['DELETE /v1/replays/gone']);
  });

  it('still returns the result of a replay nobody cancelled', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { passed: true, durationMs: 1, steps: [] }));
    expect(await send(replay('req-4'))).toMatchObject({ ok: true, replay: { passed: true } });
  });
});
