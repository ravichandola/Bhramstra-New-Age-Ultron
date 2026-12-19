import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSessionService } from '../../services/mockSessionService';
import { clearSessionDatabase } from '../../storage/db';
import { useSessionStore } from '../useSessionStore';

/** Pause, Resume and Stop talk to the recorder; when that fails the buttons must come back and say what to do. */
describe('recording controls when the recorder fails', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    useSessionStore.getState().cleanupSubscription();
    await clearSessionDatabase();
    useSessionStore.setState({ session: null, actions: [], checkpoints: [], isBusy: false, error: null, activeTab: 'overview', hydrated: false });
    await useSessionStore.getState().hydrate();
    await useSessionStore.getState().selectTarget('staging');
    await useSessionStore.getState().startRecording();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useSessionStore.getState().cleanupSubscription();
  });

  it('Pause: frees the buttons and says the steps are safe', async () => {
    vi.spyOn(mockSessionService, 'pauseSession').mockRejectedValue(new Error('port closed'));
    await useSessionStore.getState().pauseRecording();
    const state = useSessionStore.getState();
    expect(state.isBusy).toBe(false);
    expect(state.session?.status).toBe('recording');
    expect(state.error).toMatch(/could not pause/i);
    expect(state.error).toMatch(/steps are still saved/i);
  });

  it('Stop: frees the buttons, keeps the session live and does not draft a test case', async () => {
    vi.spyOn(mockSessionService, 'stopSession').mockRejectedValue(new Error('storage full'));
    await useSessionStore.getState().stopRecording();
    const state = useSessionStore.getState();
    expect(state.isBusy).toBe(false);
    expect(state.session?.status).toBe('recording');
    expect(state.activeTab).toBe('overview');
    expect(state.error).toMatch(/could not stop/i);
    expect(state.error).toMatch(/try again/i);
  });

  it('Resume: frees the buttons and shows the reason the recorder gave', async () => {
    await useSessionStore.getState().pauseRecording();
    vi.spyOn(mockSessionService, 'resumeSession').mockRejectedValue(new Error('Open a page on example.com, then press Resume.'));
    await useSessionStore.getState().resumeRecording();
    const state = useSessionStore.getState();
    expect(state.isBusy).toBe(false);
    expect(state.session?.status).toBe('paused');
    expect(state.error).toMatch(/could not resume/i);
    expect(state.error).toContain('Open a page on example.com');
  });

  it('a later success clears the old error', async () => {
    const spy = vi.spyOn(mockSessionService, 'pauseSession').mockRejectedValueOnce(new Error('x'));
    await useSessionStore.getState().pauseRecording();
    expect(useSessionStore.getState().error).not.toBeNull();
    spy.mockRestore();
    await useSessionStore.getState().pauseRecording();
    expect(useSessionStore.getState().error).toBeNull();
    expect(useSessionStore.getState().session?.status).toBe('paused');
  });
});
