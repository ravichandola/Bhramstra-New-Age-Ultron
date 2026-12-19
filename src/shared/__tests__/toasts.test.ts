import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notify, pauseToast, resumeToast, useFeedbackStore } from '../confirm';

const tones = () => useFeedbackStore.getState().toasts.map((t) => `${t.tone}:${t.message}`);

describe('toasts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useFeedbackStore.setState({ request: null, toasts: [] });
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it('keeps an unread error when newer successes arrive', () => {
    notify('bad', 'error');
    notify('a');
    notify('b');
    notify('c');
    expect(tones()).toEqual(['error:bad', 'success:b', 'success:c']);
  });

  it('lets a new error replace the oldest error only when every toast is an error', () => {
    notify('e1', 'error');
    notify('e2', 'error');
    notify('e3', 'error');
    notify('ok');
    expect(tones()).toEqual(['error:e1', 'error:e2', 'error:e3', 'success:ok']);
    useFeedbackStore.setState({ toasts: useFeedbackStore.getState().toasts.slice(0, 3) });
    notify('e4', 'error');
    expect(tones()).toEqual(['error:e2', 'error:e3', 'error:e4']);
  });

  it('dismisses after the tone duration', () => {
    notify('hi');
    vi.advanceTimersByTime(3599);
    expect(useFeedbackStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(useFeedbackStore.getState().toasts).toHaveLength(0);
  });

  it('pauses while held and resumes with the time left', () => {
    notify('hi');
    const id = useFeedbackStore.getState().toasts[0]!.id;
    vi.advanceTimersByTime(3000);
    pauseToast(id);
    vi.advanceTimersByTime(60000);
    expect(useFeedbackStore.getState().toasts).toHaveLength(1);
    resumeToast(id);
    vi.advanceTimersByTime(599);
    expect(useFeedbackStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(useFeedbackStore.getState().toasts).toHaveLength(0);
  });

  it('keeps errors longer than successes', () => {
    notify('bad', 'error');
    vi.advanceTimersByTime(9999);
    expect(useFeedbackStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(useFeedbackStore.getState().toasts).toHaveLength(0);
  });
});
