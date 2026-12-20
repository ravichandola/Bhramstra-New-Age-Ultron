import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mockSessionService } from '../../services/mockSessionService';
import type { SessionService } from '../../services/sessionService';
import { clearSessionDatabase } from '../../storage/db';
import type { MockStreamUpdate } from '../../types/session';
import { setSessionService, useSessionStore } from '../useSessionStore';

let push: ((update: MockStreamUpdate) => void) | undefined;
const service = Object.assign(Object.create(mockSessionService), {
  subscribeActions: (_id: string, onUpdate: (u: MockStreamUpdate) => void) => {
    push = onUpdate;
    return () => { push = undefined; };
  },
}) as SessionService;

describe('the recorded tab was closed', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    push = undefined;
    setSessionService(service);
    useSessionStore.getState().cleanupSubscription();
    await clearSessionDatabase();
    useSessionStore.setState({ session: null, actions: [], checkpoints: [], isBusy: false, error: null, pauseReason: null, hydrated: false });
    await useSessionStore.getState().hydrate();
    await useSessionStore.getState().selectTarget('staging');
    await useSessionStore.getState().startRecording();
  });

  afterEach(() => {
    useSessionStore.getState().cleanupSubscription();
    setSessionService(mockSessionService);
  });

  it('pauses the session and remembers why', async () => {
    expect(push).toBeDefined();
    push!({ tabClosed: true });
    await expect.poll(() => useSessionStore.getState().session?.status).toBe('paused');
    expect(useSessionStore.getState().pauseReason).toBe('tab-closed');
    expect(useSessionStore.getState().isBusy).toBe(false);
  });

  it('forgets the reason on Resume', async () => {
    push!({ tabClosed: true });
    await expect.poll(() => useSessionStore.getState().pauseReason).toBe('tab-closed');
    await useSessionStore.getState().resumeRecording();
    expect(useSessionStore.getState().session?.status).toBe('recording');
    expect(useSessionStore.getState().pauseReason).toBeNull();
  });

  it('forgets the reason on Stop', async () => {
    push!({ tabClosed: true });
    await expect.poll(() => useSessionStore.getState().pauseReason).toBe('tab-closed');
    await useSessionStore.getState().stopRecording({ stay: true });
    expect(useSessionStore.getState().pauseReason).toBeNull();
  });

  it('keeps the reason when Resume fails, so the message stays up', async () => {
    push!({ tabClosed: true });
    await expect.poll(() => useSessionStore.getState().pauseReason).toBe('tab-closed');
    const failing = Object.assign(Object.create(service), { resumeSession: async () => { throw new Error('Open a page on https://shop.test, then press Resume.'); } }) as SessionService;
    setSessionService(failing);
    await useSessionStore.getState().resumeRecording();
    expect(useSessionStore.getState().pauseReason).toBe('tab-closed');
    expect(useSessionStore.getState().error).toContain('Open a page on https://shop.test');
  });

  it('does not set a reason when the person paused it themselves', async () => {
    await useSessionStore.getState().pauseRecording();
    expect(useSessionStore.getState().pauseReason).toBeNull();
  });

  it('leaves it to a Pause or Stop already running', async () => {
    useSessionStore.setState({ isBusy: true });
    push!({ tabClosed: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(useSessionStore.getState().session?.status).toBe('recording');
    expect(useSessionStore.getState().pauseReason).toBeNull();
  });

  it('says the tab closed, not "could not pause", when the automatic pause fails', async () => {
    setSessionService(Object.assign(Object.create(service), { pauseSession: async () => { throw new Error('port closed'); } }) as SessionService);
    push!({ tabClosed: true });
    await expect.poll(() => useSessionStore.getState().error).toMatch(/recorded tab was closed/i);
    expect(useSessionStore.getState().error).toMatch(/steps are still saved/i);
    expect(useSessionStore.getState().isBusy).toBe(false);
  });

  it('explains a pause that happened while the panel was closed, when it opens again', async () => {
    await useSessionStore.getState().pauseRecording();
    useSessionStore.setState({ pauseReason: null, hydrated: false });
    setSessionService(Object.assign(Object.create(service), { getPauseReason: async () => 'tab-closed' as const }) as SessionService);
    await useSessionStore.getState().hydrate();
    expect(useSessionStore.getState().session?.status).toBe('paused');
    expect(useSessionStore.getState().pauseReason).toBe('tab-closed');
  });

  it('pauses with the browser-restarted reason, and uses the restart pause so closed time is not counted', async () => {
    let restartPauses = 0;
    setSessionService(Object.assign(Object.create(service), { pauseAfterRestart: async (id: string) => { restartPauses += 1; return mockSessionService.pauseSession(id); } }) as SessionService);
    push!({ pausedReason: 'browser-restarted' });
    await expect.poll(() => useSessionStore.getState().session?.status).toBe('paused');
    expect(useSessionStore.getState().pauseReason).toBe('browser-restarted');
    expect(restartPauses).toBe(1);
  });

  it('hydrate asks the service to recover a recording whose tabs are gone, before it listens', async () => {
    const calls: string[] = [];
    setSessionService(Object.assign(Object.create(service), { recoverAfterRestart: async () => { calls.push('recover'); return 'browser-restarted' as const; } }) as SessionService);
    useSessionStore.setState({ hydrated: false });
    await useSessionStore.getState().hydrate();
    expect(calls).toEqual(['recover']);
  });

  it('shows the restart reason for a paused recording when the panel opens', async () => {
    await useSessionStore.getState().pauseRecording();
    useSessionStore.setState({ pauseReason: null, hydrated: false });
    setSessionService(Object.assign(Object.create(service), { getPauseReason: async () => 'browser-restarted' as const }) as SessionService);
    await useSessionStore.getState().hydrate();
    expect(useSessionStore.getState().pauseReason).toBe('browser-restarted');
  });
});
