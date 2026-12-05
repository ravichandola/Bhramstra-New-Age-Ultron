import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSessionDatabase } from '../../storage/db';
import { useSessionStore } from '../useSessionStore';

describe('useSessionStore state transitions and persistence', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    window.localStorage.clear();
    useSessionStore.getState().cleanupSubscription();
    await clearSessionDatabase();
    useSessionStore.setState({
      targets: [],
      selectedTargetId: null,
      session: null,
      actions: [],
      checkpoints: [],
      activeDurationMs: 0,
      activeTab: 'overview',
      hydrated: false,
      isBusy: false,
      error: null,
    });
  });

  afterEach(() => {
    useSessionStore.getState().cleanupSubscription();
    vi.useRealTimers();
  });

  it('transitions Idle -> Recording -> Paused -> Recording -> Stopped and survives re-hydration', async () => {
    await useSessionStore.getState().hydrate();
    expect(useSessionStore.getState().selectedTargetId).toBeNull();

    // Cannot start without selecting a target
    await useSessionStore.getState().startRecording();
    expect(useSessionStore.getState().session).toBeNull();
    expect(useSessionStore.getState().error).toMatch(/Select a target/i);

    await useSessionStore.getState().selectTarget('orders-staging');
    await useSessionStore.getState().startRecording();
    expect(useSessionStore.getState().session?.status).toBe('recording');

    // Advance 5 seconds and check timer
    vi.advanceTimersByTime(5000);
    useSessionStore.getState().tickTimer();
    expect(useSessionStore.getState().activeDurationMs).toBe(5000);

    // Pause freezes timer
    await useSessionStore.getState().pauseRecording();
    expect(useSessionStore.getState().session?.status).toBe('paused');
    vi.advanceTimersByTime(10_000);
    useSessionStore.getState().tickTimer();
    expect(useSessionStore.getState().activeDurationMs).toBe(5000);

    // Resume continues timer from paused value
    await useSessionStore.getState().resumeRecording();
    expect(useSessionStore.getState().session?.status).toBe('recording');
    vi.advanceTimersByTime(3000);
    useSessionStore.getState().tickTimer();
    expect(useSessionStore.getState().activeDurationMs).toBe(8000);

    // Simulate panel close & reopen by re-hydrating store from Dexie
    useSessionStore.getState().cleanupSubscription();
    useSessionStore.setState({
      session: null,
      actions: [],
      checkpoints: [],
      activeDurationMs: 0,
      hydrated: false,
    });
    vi.advanceTimersByTime(4000);
    await useSessionStore.getState().hydrate();
    expect(useSessionStore.getState().session?.status).toBe('recording');
    expect(useSessionStore.getState().activeDurationMs).toBe(12_000);

    // Add checkpoint while recording
    await useSessionStore.getState().addCheckpoint({
      kind: 'text_equals',
      selector: '[data-testid="title"]',
      expectedValue: 'Orders',
    });
    expect(useSessionStore.getState().checkpoints).toHaveLength(1);
    expect(useSessionStore.getState().checkpoints[0]?.status).toBe('pass');

    // Stop moves back to stopped
    await useSessionStore.getState().stopRecording();
    expect(useSessionStore.getState().session?.status).toBe('stopped');
  });
});
