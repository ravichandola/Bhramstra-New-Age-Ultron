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

/** A companion that holds the replay request open until the request is aborted, as a running short replay does. */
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

  it('aborts the replay request it is sending, so the companion stops the run', async () => {
    fetchMock.mockImplementationOnce(holdUntilAborted());
    const pending = send(replay('req-1'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'req-1' })).toMatchObject({ ok: true });

    expect(await pending).toMatchObject({ ok: false, code: 'replay_cancelled', error: expect.stringContaining('Replay cancelled') });
    expect((fetchMock.mock.calls[0]![1] as RequestInit).signal?.aborted).toBe(true);
  });

  it('does not start the companion through the native host after a cancelled request', async () => {
    fetchMock.mockImplementationOnce(holdUntilAborted());
    const pending = send(replay('req-2'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'req-2' });

    await pending;

    expect(sendNativeMessage).not.toHaveBeenCalled();
    expect(calls()).toEqual(['POST /v1/replays']);
  });

  it('stops the job of a long replay whose answer was already on its way when Cancel was pressed', async () => {
    let answer!: (res: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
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
    expect(calls()).toEqual(['POST /v1/replays', 'DELETE /v1/replays/job-9']);
  });

  it('answers a Cancel for a replay it does not know, and sends nothing', async () => {
    expect(await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'gone' })).toMatchObject({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still returns the result of a replay nobody cancelled', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { passed: true, durationMs: 1, steps: [] }));
    expect(await send(replay('req-4'))).toMatchObject({ ok: true, replay: { passed: true } });
  });
});
