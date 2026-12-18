import { describe, expect, it, vi } from 'vitest';
import type { RecordingSession } from '../../types/session';
import { splitRecording } from '../splitRecording';

const session = (status: RecordingSession['status'] = 'recording') => ({ id: 's1', targetLabel: 'Shop', status }) as RecordingSession;

describe('splitRecording', () => {
  it('reads the tab, stops this recording, then starts a new one on that tab that continues from it', async () => {
    const calls: string[] = [];
    await splitRecording({
      session: session(),
      captureTabId: async () => (calls.push('tab'), 7),
      stop: async () => void calls.push('stop'),
      start: async (tabId, from) => void calls.push(`start ${tabId} ${from.sessionId} ${from.title}`),
      titleOf: () => 'Checkout journey',
    });
    expect(calls).toEqual(['tab', 'stop', 'start 7 s1 Checkout journey']);
  });

  it('falls back to a title from the environment when no test case was drafted', async () => {
    const start = vi.fn().mockResolvedValue(undefined);
    await splitRecording({ session: session('paused'), captureTabId: async () => undefined, stop: async () => {}, start, titleOf: () => undefined });
    expect(start).toHaveBeenCalledWith(undefined, { sessionId: 's1', title: 'Shop journey' });
  });

  it('does nothing when nothing is recording', async () => {
    const stop = vi.fn();
    await splitRecording({ session: session('stopped'), captureTabId: async () => 1, stop, start: vi.fn(), titleOf: () => undefined });
    await splitRecording({ session: null, captureTabId: async () => 1, stop, start: vi.fn(), titleOf: () => undefined });
    expect(stop).not.toHaveBeenCalled();
  });
});
