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
      pages: [],
      currentPageName: null,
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

    // Cannot start without selecting an environment
    await useSessionStore.getState().startRecording();
    expect(useSessionStore.getState().session).toBeNull();
    expect(useSessionStore.getState().error).toMatch(/Select an environment/i);

    await useSessionStore.getState().selectTarget('staging');
    await useSessionStore.getState().startRecording();
    expect(useSessionStore.getState().session?.status).toBe('recording');
    expect(useSessionStore.getState().actions).toHaveLength(0);

    // Advance 5 seconds and check timer (and confirm no fake actions auto-spawn)
    vi.advanceTimersByTime(5000);
    useSessionStore.getState().tickTimer();
    expect(useSessionStore.getState().activeDurationMs).toBe(5000);
    expect(useSessionStore.getState().actions).toHaveLength(0);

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

  it('adds, selects, deduplicates, and persists custom environments across re-hydration', async () => {
    await useSessionStore.getState().hydrate();
    expect(useSessionStore.getState().targets.map((t) => t.label)).toEqual([
      'QA',
      'Staging',
      'UAT',
    ]);

    const created = await useSessionStore
      .getState()
      .addCustomEnvironment('  Production  ');
    expect(created).not.toBeNull();
    expect(created?.label).toBe('Production');
    expect(useSessionStore.getState().selectedTargetId).toBe(created?.id);
    expect(useSessionStore.getState().targets.map((t) => t.label)).toEqual([
      'QA',
      'Staging',
      'UAT',
      'Production',
    ]);

    // Case-insensitive match selects existing environment instead of duplicating
    const duplicate = await useSessionStore
      .getState()
      .addCustomEnvironment('qa');
    expect(duplicate?.id).toBe('qa');
    expect(useSessionStore.getState().selectedTargetId).toBe('qa');
    expect(useSessionStore.getState().targets).toHaveLength(4);

    // Re-hydrate from storage preserves custom environment
    useSessionStore.setState({ targets: [], selectedTargetId: null, hydrated: false });
    await useSessionStore.getState().hydrate();
    expect(useSessionStore.getState().targets.map((t) => t.label)).toEqual([
      'QA',
      'Staging',
      'UAT',
      'Production',
    ]);
    expect(useSessionStore.getState().selectedTargetId).toBe('qa');
  });

  it('adds and switches page tags before and during recording and stamps checkpoints', async () => {
    await useSessionStore.getState().hydrate();
    await useSessionStore.getState().selectTarget('qa');

    const added = await useSessionStore.getState().addPage('Order page');
    expect(added).toBe('Order page');
    expect(useSessionStore.getState().currentPageName).toBe('Order page');

    await useSessionStore.getState().startRecording();
    expect(useSessionStore.getState().session?.currentPageName).toBe('Order page');

    await useSessionStore.getState().addCheckpoint({
      kind: 'visible',
      selector: '[data-testid="order-total"]',
      expectedValue: 'Total',
    });
    expect(useSessionStore.getState().checkpoints[0]?.pageName).toBe('Order page');
    expect(useSessionStore.getState().actions[0]?.pageName).toBe('Order page');

    // Switch to Checkout page mid-session
    vi.advanceTimersByTime(1000);
    await useSessionStore.getState().addPage('Checkout page');
    expect(useSessionStore.getState().session?.currentPageName).toBe('Checkout page');
    expect(useSessionStore.getState().session?.pages).toEqual([
      'Order page',
      'Checkout page',
    ]);

    await useSessionStore.getState().addCheckpoint({
      kind: 'visible',
      selector: '[data-testid="pay-btn"]',
      expectedValue: 'Pay now',
    });
    expect(useSessionStore.getState().checkpoints[1]?.pageName).toBe('Checkout page');
    expect(useSessionStore.getState().actions[1]?.pageName).toBe('Checkout page');
  });
});
