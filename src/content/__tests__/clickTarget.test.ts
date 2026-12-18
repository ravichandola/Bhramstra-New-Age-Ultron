import { describe, expect, it, vi } from 'vitest';
import { composedTargets, findClickable, insideClosedRoots, pointIn } from '../clickTarget';

/** The chain from the element to just under the body, as a click's composed path gives it. */
const chain = (html: string) => {
  document.body.innerHTML = html;
  const path: Element[] = [];
  for (let el: Element | null = document.getElementById('t'); el; el = el.parentElement) path.push(el);
  return composedTargets(path);
};

describe('findClickable', () => {
  it.each([
    ['<button><span id="t">Go</span></button>', 'button'],
    ['<div role="option"><span id="t">A</span></div>', 'div'],
    ['<div data-action="x"><i id="t"></i></div>', 'div'],
    ['<canvas id="t"></canvas>', 'canvas'],
  ])('picks the clickable element of %s', (html, tag) => {
    expect(findClickable(chain(html))?.localName).toBe(tag);
  });

  it.each([
    '<p id="t">text</p>',
    '<input id="t">',
    '<textarea id="t"></textarea>',
    '<label><span id="t">Name</span><input></label>',
  ])('records nothing for %s', (html) => {
    expect(findClickable(chain(html))).toBeNull();
  });

  it('leaves an element with only a pointer cursor to the plain click path', () => {
    expect(findClickable(chain('<div id="t" style="cursor:pointer">Open</div>'))).toBeNull();
  });
});

describe('insideClosedRoots', () => {
  it('puts what is inside a closed root in front of its host', () => {
    document.body.innerHTML = '<div id="h"></div>';
    const host = document.getElementById('h')!;
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<button><b>Pay</b></button>';
    root.elementFromPoint = () => root.querySelector('b');
    const out = insideClosedRoots([host], 1, 1, (el) => (el === host ? root : null));
    expect(out.host).toBe(host);
    expect(out.targets.map((e) => e.localName)).toEqual(['b', 'button', 'div']);
  });

  it('leaves open roots and ordinary elements alone', () => {
    const el = document.createElement('div');
    const openOrClosed = vi.fn(() => el.attachShadow({ mode: 'open' }));
    expect(insideClosedRoots([el], 1, 1, openOrClosed)).toEqual({ targets: [el], host: null });
    expect(insideClosedRoots([], 1, 1, openOrClosed)).toEqual({ targets: [], host: null });
  });
});

describe('pointIn', () => {
  it('gives fractions inside the box, clamped, and the middle without layout', () => {
    const el = document.createElement('div');
    expect(pointIn(el, 5, 5)).toEqual({ x: 0.5, y: 0.5 });
    el.getBoundingClientRect = () => new DOMRect(10, 10, 100, 50);
    expect(pointIn(el, 35, 1000)).toEqual({ x: 0.25, y: 1 });
  });
});
