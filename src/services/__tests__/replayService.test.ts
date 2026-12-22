import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionItem, RecordingSession } from '../../types/session';
import { cancelReplay, ReplayCancelledError, replaySession } from '../replayService';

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

  it('keeps asking while the worker restarts, and gives up after about ten seconds of lost answers in a row', async () => {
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
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'j1' }));
  });

  it('sends a request id with the replay so Cancel can find it before any job id', async () => {
    send.mockResolvedValueOnce({ ok: true, replay: { passed: true, durationMs: 1, steps: [] } });
    await run();
    expect(send.mock.calls[0]![0]).toMatchObject({ type: 'BHRAMASTRA_SCAN_REPLAY', requestId: expect.stringMatching(/^[A-Za-z0-9-]{1,64}$/) });
  });

  it('never returns a Green result for a short replay that was cancelled while it ran', async () => {
    let answer!: (value: unknown) => void;
    send.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    send.mockResolvedValue({ ok: true });
    const pending = run();
    const assertion = expect(pending).rejects.toBeInstanceOf(ReplayCancelledError);
    await cancelReplay();
    answer({ ok: true, replay: { passed: true, durationMs: 1, steps: [] } });
    await assertion;
    const requestId = send.mock.calls[0]![0].requestId;
    expect(send).toHaveBeenCalledWith({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId });
  });

  it('stops a long replay whose job id arrived only after Cancel was pressed', async () => {
    let answer!: (value: unknown) => void;
    send.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    send.mockResolvedValue({ ok: true });
    const pending = run();
    const assertion = expect(pending).rejects.toThrow('Replay cancelled');
    await cancelReplay();
    answer({ ok: true, replayJobId: 'late-job' });
    await assertion;
    expect(send).toHaveBeenLastCalledWith({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'late-job' });
  });

  it('reports a replay the worker stopped on Cancel as cancelled, not as a failure', async () => {
    send.mockResolvedValueOnce({ ok: false, code: 'replay_cancelled', error: 'Replay cancelled.' });
    await expect(run()).rejects.toBeInstanceOf(ReplayCancelledError);
  });

  it('ignores a result that arrives after Cancel during polling', async () => {
    send.mockResolvedValueOnce({ ok: true, replayJobId: 'j1' });
    send.mockResolvedValue({ ok: true });
    const pending = run();
    const assertion = expect(pending).rejects.toBeInstanceOf(ReplayCancelledError);
    await vi.advanceTimersByTimeAsync(10);
    await cancelReplay();
    send.mockResolvedValue(done);
    await vi.advanceTimersByTimeAsync(2100);
    await assertion;
  });

  it('cancel does nothing when no replay is running', async () => {
    await cancelReplay();
    expect(send).not.toHaveBeenCalled();
  });
});
