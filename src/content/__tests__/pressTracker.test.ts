import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPressTracker } from '../pressTracker';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const setup = () => {
  const onRemoved = vi.fn();
  const element = document.body.appendChild(document.createElement('div'));
  const tracker = createPressTracker<string>(onRemoved);
  tracker.press(element, () => 'captured');
  return { onRemoved, element, tracker };
};

describe('createPressTracker', () => {
  it('hands over an option removed before any click', () => {
    const { onRemoved, element, tracker } = setup();
    element.remove();
    tracker.release();
    vi.advanceTimersByTime(300);
    expect(onRemoved).toHaveBeenCalledWith('captured');
  });

  it('stays quiet when the click arrives, or the option stays', () => {
    const clicked = setup();
    clicked.tracker.release();
    clicked.tracker.clicked(clicked.element);
    clicked.element.remove();
    const stays = setup();
    stays.tracker.release();
    vi.advanceTimersByTime(300);
    expect(clicked.onRemoved).not.toHaveBeenCalled();
    expect(stays.onRemoved).not.toHaveBeenCalled();
  });
});
