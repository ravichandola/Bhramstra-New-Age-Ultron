import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionItem, RecordingSession } from '../../types/session';
import { cancelReplay, replaySession } from '../replayService';

const session = { id: 's' } as RecordingSession;
const run = () => replaySession(session, [] as ActionItem[], []);
const done = { ok: true, replay: { passed: true, durationMs: 5, steps: [], jobId: 'j1' } };
let send: ReturnType<typeof vi.fn>;

describe('replaySession', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    send = vi.fn();
    vi.stubGlobal('chrome', { runtime: { sendMessage: send } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns a short replay from the first answer', async () => {
    send.mockResolvedValueOnce({ ok: true, replay: { passed: true, durationMs: 1, steps: [] } });
    await expect(run()).resolves.toMatchObject({ passed: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('follows a long replay with short messages until it ends', async () => {
    send.mockResolvedValueOnce({ ok: true, replayJobId: 'j1' });
    send.mockResolvedValueOnce({ ok: true, replayJobId: 'j1' });
    send.mockResolvedValueOnce(done);
    const pending = run();
    await vi.advanceTimersByTimeAsync(4100);
    await expect(pending).resolves.toMatchObject({ passed: true, jobId: 'j1' });
    expect(send.mock.calls.map((c) => c[0].type)).toEqual(['BHRAMASTRA_SCAN_REPLAY', 'BHRAMASTRA_SCAN_REPLAY_GET', 'BHRAMASTRA_SCAN_REPLAY_GET']);
  });

  it('keeps asking while the worker restarts, and gives up after five lost answers in a row', async () => {
    send.mockResolvedValueOnce({ ok: true, replayJobId: 'j1' });
    send.mockRejectedValueOnce(new Error('port closed'));
    send.mockResolvedValueOnce(done);
    const ok = run();
    await vi.advanceTimersByTimeAsync(4100);
    await expect(ok).resolves.toMatchObject({ passed: true });

    send.mockReset();
    send.mockResolvedValueOnce({ ok: true, replayJobId: 'j1' });
    send.mockRejectedValue(new Error('gone'));
    const lost = run();
    const assertion = expect(lost).rejects.toThrow('Lost contact');
    await vi.advanceTimersByTimeAsync(12_000);
    await assertion;
  });

  it('reports an interrupted replay', async () => {
    send.mockResolvedValueOnce({ ok: true, replayJobId: 'j1' });
    send.mockResolvedValueOnce({ ok: false, error: 'Replay was interrupted' });
    const pending = run();
    const assertion = expect(pending).rejects.toThrow('Replay was interrupted');
    await vi.advanceTimersByTimeAsync(2100);
    await assertion;
  });

  it('cancels the job it is waiting for', async () => {
    send.mockResolvedValueOnce({ ok: true, replayJobId: 'j1' });
    send.mockResolvedValue({ ok: true });
    const pending = run();
    const assertion = expect(pending).rejects.toThrow('cancelled');
    await vi.advanceTimersByTimeAsync(10);
    await cancelReplay();
    await vi.advanceTimersByTimeAsync(2100);
    await assertion;
    expect(send).toHaveBeenCalledWith({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'j1' });
  });

  it('cancel does nothing when no replay is running', async () => {
    await cancelReplay();
    expect(send).not.toHaveBeenCalled();
  });
});
