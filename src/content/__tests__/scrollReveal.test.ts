import { describe, expect, it } from 'vitest';
import { createScrollTracker } from '../scrollReveal';

const setup = () => {
  document.body.innerHTML = '<div id="list"></div><button id="outside"></button>';
  let time = 0;
  const list = document.getElementById('list')!;
  const tracker = createScrollTracker(() => time);
  const addRow = () => list.appendChild(document.createElement('button'));
  return { list, tracker, addRow, later: (ms: number) => { time += ms; } };
};

describe('createScrollTracker', () => {
  it('claims a step inside a list that rendered rows, once', () => {
    const { list, tracker, addRow } = setup();
    list.scrollTop = 200;
    tracker.scrolled(list);
    const row = addRow();
    expect(tracker.claim(row)).toEqual({ container: list, direction: 'down' });
    expect(tracker.claim(row)).toBeNull();
  });

  it('remembers an upward scroll', () => {
    const { list, tracker, addRow } = setup();
    list.scrollTop = 500;
    tracker.scrolled(list);
    list.scrollTop = 100;
    tracker.scrolled(list);
    expect(tracker.claim(addRow())?.direction).toBe('up');
  });

  it('ignores plain scrolling, outside targets and old scrolls', () => {
    const plain = setup();
    const existing = plain.addRow();
    plain.tracker.scrolled(plain.list);
    expect(plain.tracker.claim(existing)).toBeNull();

    const other = setup();
    other.tracker.scrolled(other.list);
    other.addRow();
    expect(other.tracker.claim(document.getElementById('outside')!)).toBeNull();

    const old = setup();
    old.tracker.scrolled(old.list);
    const row = old.addRow();
    old.later(16_000);
    expect(old.tracker.claim(row)).toBeNull();
  });
});
