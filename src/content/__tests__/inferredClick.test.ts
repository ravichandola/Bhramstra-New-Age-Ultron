import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInferredClicks, looksLikeControl } from '../inferredClick';

const el = (html: string) => {
  document.body.innerHTML = `<section>${html}</section>`;
  return document.getElementById('t')!;
};

describe('looksLikeControl', () => {
  it('accepts a small named block only', () => {
    expect(looksLikeControl(el('<div id="t">Approve</div>'))).toBe(true);
    expect(looksLikeControl(el(`<div id="t">${'x'.repeat(81)}</div>`))).toBe(false);
    expect(looksLikeControl(el('<div id="t"></div>'))).toBe(false);
    expect(looksLikeControl(el('<label><span id="t">Name</span></label>'))).toBe(false);
    expect(looksLikeControl(document.body)).toBe(false);
  });
});

describe('createInferredClicks', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const watch = (sign = false) => {
    const target = el('<div id="t">Go</div>');
    const onReaction = vi.fn();
    const clicks = createInferredClicks();
    clicks.watch(target, onReaction, () => sign);
    return { target, onReaction, clicks };
  };

  it('stays quiet without a reaction', () => {
    const { onReaction } = watch();
    vi.advanceTimersByTime(600);
    expect(onReaction).not.toHaveBeenCalled();
  });

  it('counts a change near the target, or another sign', () => {
    const changed = watch();
    changed.target.classList.add('on');
    changed.clicks.flush();
    expect(changed.onReaction).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(600);
    expect(changed.onReaction).toHaveBeenCalledTimes(1);

    const signed = watch(true);
    vi.advanceTimersByTime(600);
    expect(signed.onReaction).toHaveBeenCalledTimes(1);
  });

  it('forgets a pending click on reset', () => {
    const { onReaction, clicks } = watch(true);
    clicks.reset();
    vi.advanceTimersByTime(600);
    expect(onReaction).not.toHaveBeenCalled();
  });
});
