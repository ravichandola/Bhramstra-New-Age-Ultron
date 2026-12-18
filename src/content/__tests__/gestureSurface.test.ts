import { afterEach, describe, expect, it, vi } from 'vitest';
import { gestureSurfaceFor, looksPersonal, modifiersOf } from '../gestureSurface';
import type { GesturePoint } from '../../gestures/types';
import { formatGestureStep } from '../stepFormatter';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});
const el = (id: string) => document.getElementById(id)!;
const chain = (id: string) => {
  const out: Element[] = [];
  for (let e: Element | null = el(id); e && e !== document.body; e = e.parentElement) out.push(e);
  return out;
};

describe('gestureSurfaceFor', () => {
  it('finds a canvas, even inside a drag handle', () => {
    document.body.innerHTML = '<div data-draggable><canvas id="c"></canvas></div>';
    expect(gestureSurfaceFor(chain('c'))).toBe(el('c'));
  });
  it('finds the outer svg of a chart but not a small icon or one inside a button', () => {
    document.body.innerHTML = '<svg id="big"><g><path id="p"/></g></svg><button><svg id="icon"><path id="q"/></svg></button>';
    Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100);
    expect(gestureSurfaceFor(chain('p'))).toBe(el('big'));
    expect(gestureSurfaceFor(chain('q'))).toBeNull();
    Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 16, 16);
    expect(gestureSurfaceFor(chain('p'))).toBeNull();
  });
  it('finds application and slider regions', () => {
    document.body.innerHTML = '<div id="a" role="application"><span id="s"></span></div>';
    expect(gestureSurfaceFor(chain('s'))).toBe(el('a'));
  });
  it('finds a touch-action none element but not a drag handle', () => {
    // jsdom does not know touch-action, so the computed style is stubbed.
    const real = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((e: Element) => (e.hasAttribute('data-ta') ? ({ getPropertyValue: () => 'none' } as unknown as CSSStyleDeclaration) : real(e)));
    document.body.innerHTML = '<div id="t" data-ta style="touch-action: none"></div><div id="h" data-ta class="drag-handle" style="touch-action: none"></div>';
    expect(gestureSurfaceFor(chain('t'))).toBe(el('t'));
    expect(gestureSurfaceFor(chain('h'))).toBeNull();
  });
  it('ignores plain content', () => {
    document.body.innerHTML = '<p id="x">hi</p>';
    expect(gestureSurfaceFor(chain('x'))).toBeNull();
  });
});

describe('looksPersonal', () => {
  it('reads the label, id, class and the words next to the surface', () => {
    document.body.innerHTML = '<div><canvas id="a" aria-label="Signature"></canvas></div><div><canvas id="b" class="sig-pad signature"></canvas></div><div><label>Sign here</label><canvas id="c"></canvas></div><div><canvas id="d" aria-label="Map"></canvas></div><div><p>Please confirm</p><canvas id="e"></canvas></div><div id="page"><canvas id="f"></canvas><p>Signature</p><p>x</p><canvas id="g"></canvas></div>';
    expect(looksPersonal(el('a'))).toBe(true);
    expect(looksPersonal(el('b'))).toBe(true);
    expect(looksPersonal(el('c'))).toBe(true);
    expect(looksPersonal(el('d'))).toBe(false);
    expect(looksPersonal(el('e'))).toBe(false);
    expect(looksPersonal(el('f'))).toBe(false);
  });
});

describe('modifiersOf', () => {
  it('maps like shortcut steps', () => {
    expect(modifiersOf({ ctrlKey: true, metaKey: false, altKey: true, shiftKey: true })).toEqual(['ControlOrMeta', 'Alt', 'Shift']);
    expect(modifiersOf({ ctrlKey: true, metaKey: true, altKey: false, shiftKey: false })).toEqual(['Control', 'Meta']);
    expect(modifiersOf({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false })).toEqual([]);
  });
});

describe('formatGestureStep', () => {
  it('names the surface and the result', () => {
    document.body.innerHTML = '<canvas id="c" aria-label="Signature"></canvas><canvas id="u"></canvas>';
    const path: GesturePoint[] = [[0, 0, 0], [0.5, 0.5, 5], [1, 0, 10]];
    const g = { type: 'path' as const, path, box: { width: 1, height: 1 }, holdMs: 0, durationMs: 10 };
    expect(formatGestureStep(el('c'), g)).toMatchObject({ label: 'Draw on "Signature" canvas', result: 'Drawn', elementType: 'canvas' });
    expect(formatGestureStep(el('u'), { type: 'wheel', at: [0.5, 0.5], deltaX: 0, deltaY: 5, box: { width: 1, height: 1 } }).label).toBe('Zoom out on unnamed canvas (needs review)');
  });
});
