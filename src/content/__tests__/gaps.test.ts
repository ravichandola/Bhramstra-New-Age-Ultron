import { describe, expect, it, vi } from 'vitest';
import { CANVAS_GAP, CLOSED_SHADOW_GAP, createGapReporter, unrecordableReason } from '../gaps';

const make = (html: string) => {
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
};

describe('unrecordableReason', () => {
  it('names canvas clicks and closed web components', () => {
    expect(unrecordableReason(make('<canvas></canvas>'))).toBe(CANVAS_GAP);
    expect(unrecordableReason(make('<pay-button></pay-button>'))).toBe(CLOSED_SHADOW_GAP);
  });

  it('stays quiet for ordinary elements and readable components', () => {
    expect(unrecordableReason(make('<div></div>'))).toBeNull();
    expect(unrecordableReason(make('<my-card>Title</my-card>'))).toBeNull();
    expect(unrecordableReason(make('<my-card><i></i></my-card>'))).toBeNull();
    const open = make('<my-icon></my-icon>');
    open.attachShadow({ mode: 'open' });
    expect(unrecordableReason(open)).toBeNull();
  });
});

describe('createGapReporter', () => {
  it('sends a reason once per recording', () => {
    const send = vi.fn();
    const report = createGapReporter(send);
    report('r1', 'a');
    report('r1', 'a');
    report('r1', 'b');
    report('r2', 'a');
    expect(send.mock.calls).toEqual([['r1', 'a'], ['r1', 'b'], ['r2', 'a']]);
  });
});
