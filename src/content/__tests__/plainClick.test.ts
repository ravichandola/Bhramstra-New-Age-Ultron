import { afterEach, describe, expect, it, vi } from 'vitest';
import { composedTargets } from '../clickTarget';
import { isNoiseClick, movedFar, pickPlainTarget, type PlainPick } from '../plainClick';

/** Boxes come from data-w and data-h (jsdom has no layout); the window is 1000 x 1000. */
const rectOf = function (this: Element) {
  const w = Number(this.getAttribute('data-w') ?? 0);
  const h = Number(this.getAttribute('data-h') ?? 0);
  return { left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
};

const view = { innerWidth: 1000, innerHeight: 1000, getComputedStyle: (el: Element) => window.getComputedStyle(el) } as unknown as Window;

function pick(html: string, handled = false): PlainPick & { id?: string } {
  document.body.innerHTML = `<main data-w="1000" data-h="1000">${html}</main>`;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rectOf);
  const start = document.getElementById('c')!;
  const result = pickPlainTarget(composedTargets([start, ...ancestors(start)]), view, handled);
  return 'target' in result ? { ...result, id: result.target.id || result.target.localName } : result;
}
const ancestors = (el: Element): Element[] => (el.parentElement ? [el.parentElement, ...ancestors(el.parentElement)] : []);

afterEach(() => vi.restoreAllMocks());

describe('pickPlainTarget', () => {
  const P = 'style="cursor:pointer"';
  const cases: Array<[string, string, Record<string, unknown>]> = [
    ['pointer div toggle', `<div id="t" ${P}><span id="c">On</span></div>`, { id: 't', confidence: 'likely', signals: ['pointer'] }],
    ['pointer div without text', `<div id="t" ${P} data-w="40" data-h="20"><i id="c" data-w="10" data-h="10"></i></div>`, { id: 't', confidence: 'likely', signals: ['pointer', 'icon'] }],
    ['inherited pointer: outermost wins', `<div id="t" ${P}><span ${P} id="c">Go</span></div>`, { id: 't', confidence: 'likely', signals: ['pointer'] }],
    ['pointer element too big: the inner one is used', `<div ${P} data-w="900" data-h="900"><span ${P} id="c">Go</span></div>`, { id: 'c', confidence: 'likely', signals: ['pointer'] }],
    ['pointer element too big and nothing inside', `<div ${P} data-w="900" data-h="900"><span id="c">Go</span></div>`, { id: 'c', confidence: 'unsure', signals: [] }],
    ['card-body is not a card', '<div class="card-body"><span id="c">Go</span></div>', { id: 'c', confidence: 'unsure', signals: [] }],
    ['btn variant', '<div id="t" class="btn-primary"><span id="c">Go</span></div>', { id: 't', confidence: 'likely', signals: ['hint'] }],
    ['hint attribute', '<div id="t" jsaction="click:x"><span id="c">Go</span></div>', { id: 't', confidence: 'likely', signals: ['hint'] }],
    ['hint @click', '<div id="t" @click="go()"><span id="c">Go</span></div>', { id: 't', confidence: 'likely', signals: ['hint'] }],
    ['hint data-click*', '<div id="t" data-click-id="3"><span id="c">Go</span></div>', { id: 't', confidence: 'likely', signals: ['hint'] }],
    ['hint aria-expanded', '<div id="t" aria-expanded="false"><span id="c">More</span></div>', { id: 't', confidence: 'likely', signals: ['hint'] }],
    ['hint class chip', '<div id="t" class="x chip"><span id="c">Tag</span></div>', { id: 't', confidence: 'likely', signals: ['hint'] }],
    ['class that only contains a word', '<div id="c" class="discard">Tag</div>', { id: 'c', confidence: 'unsure', signals: [] }],
    ['table row', '<table><tbody><tr id="t"><td id="c">Ann</td></tr></tbody></table>', { id: 't', confidence: 'likely', signals: ['row'] }],
    ['role row', '<div id="t" role="row"><span id="c">Ann</span></div>', { id: 't', confidence: 'likely', signals: ['row'] }],
    ['list item in a list', '<ul><li id="t"><span id="c">Ann</span></li></ul>', { id: 't', confidence: 'likely', signals: ['row'] }],
    ['list item in a menu', '<div role="menu"><li id="t"><span id="c">Ann</span></li></div>', { id: 't', confidence: 'likely', signals: ['row'] }],
    ['list item outside a list', '<div><li id="c">Ann</li></div>', { id: 'c', confidence: 'unsure', signals: [] }],
    ['focusable', '<div id="t" tabindex="-1"><span id="c">Go</span></div>', { id: 't', confidence: 'likely', signals: ['focusable'] }],
    ['card with long text and a card class', `<div id="t" class="card"><p id="c">${'word '.repeat(40)}</p></div>`, { id: 't', confidence: 'likely', signals: ['hint'] }],
    ['icon in a named parent', '<span id="t" aria-label="Close"><svg data-w="16" data-h="16"><path id="c"></path></svg></span>', { id: 't', confidence: 'likely', signals: ['icon'] }],
    ['icon in a titled parent two levels up', '<button-ish id="t" title="Edit"><span><i id="c" data-w="16" data-h="16"></i></span></button-ish>', { id: 't', confidence: 'likely', signals: ['icon'] }],
    ['icon with no named parent', '<div><i id="c" data-w="16" data-h="16"></i></div>', { id: 'c', confidence: 'likely', signals: ['icon'] }],
    ['big image is not an icon', '<div><img id="c" alt="Photo" data-w="300" data-h="200"></div>', { id: 'c', confidence: 'unsure', signals: [] }],
    ['plain text', '<p id="c">Welcome back</p>', { id: 'c', confidence: 'unsure', signals: [] }],
    ['named by aria-label only', '<div id="c" aria-label="Menu"></div>', { id: 'c', confidence: 'unsure', signals: [] }],
    ['inner element with its own name', '<div id="t"><span id="c">Pay</span></div>', { id: 'c', confidence: 'unsure', signals: [] }],
    ['blank: no name no signal', '<div id="c"></div>', { blank: true }],
    ['blank: long text no signal', `<div id="c">${'word '.repeat(40)}</div>`, { blank: true }],
    ['blank: huge named element', '<div id="c" data-w="900" data-h="900">Hello</div>', { blank: true }],
    ['inside a field', '<label id="c">Name <input></label>', { blank: true }],
    ['inside an editor', '<div contenteditable="true"><span id="c">Hello</span></div>', { blank: true }],
  ];
  it.each(cases)('%s', (_name, html, want) => {
    const got = pick(html);
    expect(got).toMatchObject(want);
  });

  it('adds the handled signal and makes an unsure click likely', () => {
    expect(pick('<p id="c">Welcome back</p>', true)).toMatchObject({ confidence: 'likely', signals: ['handled'] });
  });

  it('stops after ten levels', () => {
    let html = `<div ${'style="cursor:pointer"'} id="t"><span id="c">Go</span></div>`;
    for (let i = 0; i < 12; i += 1) html = `<div>${html}</div>`;
    expect(pick(html)).toMatchObject({ confidence: 'likely' });
    expect(pickPlainTarget([])).toEqual({ blank: true });
  });
});

describe('isNoiseClick', () => {
  const base = () => {
    document.body.innerHTML = '<div id="t">Go</div>';
    return { trusted: true, detail: 1, moved: false, selection: null, target: document.getElementById('t')!, x: 5, y: 5 };
  };
  it('lets a plain trusted click through', () => expect(isNoiseClick(base())).toBe(false));
  it('skips a script click', () => expect(isNoiseClick({ ...base(), trusted: false })).toBe(true));
  it('skips key activation and triple-clicks, not double-clicks', () => {
    expect(isNoiseClick({ ...base(), detail: 0 })).toBe(true);
    expect(isNoiseClick({ ...base(), detail: 3 })).toBe(true);
    expect(isNoiseClick({ ...base(), detail: 2 })).toBe(false);
  });
  it('skips a drag', () => expect(isNoiseClick({ ...base(), moved: true })).toBe(true));
  it('skips a click over selected text, not a collapsed selection', () => {
    const b = base();
    const range = document.createRange();
    range.selectNodeContents(b.target);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    expect(isNoiseClick({ ...b, selection })).toBe(false);
    selection.addRange(range);
    expect(isNoiseClick({ ...b, selection })).toBe(true);
    selection.removeAllRanges();
  });
  it('skips a click on a scrollbar', () => {
    const b = base();
    Object.defineProperty(b.target, 'clientWidth', { value: 90 });
    Object.defineProperty(b.target, 'clientHeight', { value: 90 });
    vi.spyOn(b.target, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    expect(isNoiseClick({ ...b, x: 50, y: 50 })).toBe(false);
    expect(isNoiseClick({ ...b, x: 95, y: 50 })).toBe(true);
    expect(isNoiseClick({ ...b, x: 50, y: 95 })).toBe(true);
  });
});

describe('movedFar', () => {
  it('is a drag past eight pixels', () => {
    expect(movedFar({ x: 0, y: 0 }, 5, 5)).toBe(false);
    expect(movedFar({ x: 0, y: 0 }, 9, 0)).toBe(true);
  });
});
