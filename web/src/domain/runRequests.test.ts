import { describe, expect, it } from 'vitest';
import { LISTENING_SECONDS, isListening, runQueueTopic, type RunQueueView } from './runRequests';

const view = (runnerSeenSecondsAgo: number | null): RunQueueView => ({ runnerSeenSecondsAgo, requests: [] });

describe('isListening', () => {
  it('says not listening when the side panel never asked', () => {
    expect(isListening(view(null))).toBe(false);
  });

  it('counts a side panel seen in the last 90 seconds as listening, and not after', () => {
    expect(isListening(view(0))).toBe(true);
    expect(isListening(view(LISTENING_SECONDS - 1))).toBe(true);
    expect(isListening(view(LISTENING_SECONDS))).toBe(false);
    expect(isListening(view(600))).toBe(false);
  });

  it('trusts presence on the run channel, however long ago the panel last asked', () => {
    expect(isListening(view(null), true)).toBe(true);
    expect(isListening(view(600), true)).toBe(true);
  });

  it('still counts a recent ask when presence says nothing, for a panel that cannot use push', () => {
    expect(isListening(view(10), false)).toBe(true);
  });
});

describe('runQueueTopic', () => {
  it('names the topic in lowercase, as the database sends on it', () => {
    expect(runQueueTopic('A1B2-WS', 'C3D4-USER')).toBe('runs:a1b2-ws:c3d4-user');
  });
});
