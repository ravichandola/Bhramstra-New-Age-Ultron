import { afterEach, describe, expect, it } from 'vitest';
import { useFeedbackStore } from '../../../shared/confirm';
import { confirmReplaceSession, replaceSessionPrompt } from '../replaceSession';

afterEach(() => useFeedbackStore.setState({ request: null }));

describe('replaceSessionPrompt', () => {
  it('names the counts and uses the agreed labels', () => {
    const p = replaceSessionPrompt(12, 3);
    expect(p.tone).toBe('warning');
    expect(p.description).toContain('12 steps and 3 checkpoints');
    expect(p.confirmLabel).toBe('Replace and record');
    expect(p.cancelLabel).toBe('Keep it');
  });

  it('mentions the draft only when there are steps', () => {
    expect(replaceSessionPrompt(2, 1).description).toContain('draft test case stays');
    expect(replaceSessionPrompt(0, 2).description).not.toContain('draft');
  });

  it('uses the singular for one', () => {
    expect(replaceSessionPrompt(1, 1).description).toContain('1 step and 1 checkpoint ');
  });
});

describe('confirmReplaceSession', () => {
  it('does not ask when nothing is saved', async () => {
    await expect(confirmReplaceSession(false, 0, 0)).resolves.toBe(true);
    expect(useFeedbackStore.getState().request).toBeNull();
  });

  it('resolves true only when confirmed', async () => {
    const p = confirmReplaceSession(true, 4, 0);
    const req = useFeedbackStore.getState().request;
    expect(req?.title).toBe('Replace the saved session?');
    req?.resolve(true);
    await expect(p).resolves.toBe(true);
  });

  it('resolves false when cancelled', async () => {
    const p = confirmReplaceSession(true, 4, 0);
    useFeedbackStore.getState().request?.resolve(false);
    await expect(p).resolves.toBe(false);
  });
});
