import { afterEach, describe, expect, it } from 'vitest';
import { canHostShadow, captureLocator, crossOriginFrameSelector, DATA_DEPENDENT_REASON, isSolid, matchSteps } from '../engine';
import type { LocatorOption, LocatorPlan } from '../types';

afterEach(() => {
  document.body.innerHTML = '';
});

/** Renders `html` and returns the element marked `data-pick`. */
const render = (html: string) => {
  document.body.innerHTML = html;
  return document.querySelector('[data-pick]')!;
};
const capture = (html: string) => captureLocator(render(html), 'doc');
const selected = (plan: LocatorPlan) => plan.candidates.find((c) => c.id === plan.selectedId)!;
const byReason = (plan: LocatorPlan, reason: string) => plan.candidates.find((c) => c.reason === reason);

describe('which candidates are recorded', () => {
  it('records an explicit test id first and selects it', () => {
    const plan = capture('<button data-pick data-testid="save">Save</button>');
    expect(plan.candidates[0]).toMatchObject({ steps: [{ kind: 'testId', value: 'save' }], reason: 'Explicit test ID', matchCount: 1, fragile: false });
    expect(selected(plan)).toBe(plan.candidates[0]);
  });

  it('records the exact role and accessible name, and writes it as a Playwright selector', () => {
    const plan = capture('<button data-pick>Save</button>');
    expect(selected(plan).steps).toEqual([{ kind: 'role', role: 'button', name: 'Save' }]);
    expect(plan.selector).toBe('role=button[name="Save"]');
  });

  it('records the label of a field, and its placeholder', () => {
    const plan = capture('<label>Email <input data-pick placeholder="you@work"></label>');
    expect(byReason(plan, 'Associated label')?.steps).toEqual([{ kind: 'label', value: 'Email' }]);
    expect(byReason(plan, 'Exact placeholder')?.steps).toEqual([{ kind: 'placeholder', value: 'you@work' }]);
  });

  it('records the visible text of an element with no role, but never of a field', () => {
    expect(byReason(capture('<div data-pick>Upgrade</div>'), 'Exact visible text')?.steps).toEqual([{ kind: 'text', value: 'Upgrade' }]);
    expect(byReason(capture('<textarea data-pick>typed</textarea>'), 'Exact visible text')).toBeUndefined();
    expect(byReason(capture('<select data-pick><option>One</option></select>'), 'Exact visible text')).toBeUndefined();
  });

  it('keeps text of 120 characters and skips text of 121', () => {
    expect(byReason(capture(`<div data-pick>${'a'.repeat(120)}</div>`), 'Exact visible text')).toBeDefined();
    expect(byReason(capture(`<div data-pick>${'a'.repeat(121)}</div>`), 'Exact visible text')).toBeUndefined();
  });

  it('gives a rich text editor no text candidate, as its text is what a person types', () => {
    const plan = capture('<div data-pick class="ProseMirror" contenteditable="true">draft</div>');
    expect(byReason(plan, 'Exact visible text')).toBeUndefined();
  });

  it('records a stable id and a field name, but not a generated one', () => {
    expect(byReason(capture('<div data-pick id="checkout"></div>'), 'Stable element ID')?.steps).toEqual([{ kind: 'css', value: '#checkout' }]);
    expect(byReason(capture('<input data-pick name="email">'), 'Named element')?.steps).toEqual([{ kind: 'css', value: 'input[name="email"]' }]);
    expect(byReason(capture('<div data-pick id="btn-83fj2"></div>'), 'Stable element ID')).toBeUndefined();
    expect(byReason(capture('<input data-pick name="field-83fj2">'), 'Named element')).toBeUndefined();
  });

  it('names a custom control by a stable aria-label', () => {
    const plan = capture('<div data-pick aria-label="Close dialog"></div>');
    expect(byReason(plan, 'Exact aria-label')?.steps).toEqual([{ kind: 'css', value: '[aria-label="Close\\ dialog"]' }]);
  });

  it('never stores a value that carries a URL query string', () => {
    const url = 'https://app.example/reset?token=abc123';
    const plan = capture(`<div data-pick aria-label="${url}" title="${url}">${url}</div>`);
    expect(JSON.stringify(plan.candidates.map((c) => c.steps))).not.toContain('token=abc123');
  });
});

describe('which candidate is selected', () => {
  it('prefers a candidate that finds one element and will survive a layout change', () => {
    // The generated test id finds the element once, but it is fragile; the role and name is solid.
    const plan = capture('<button data-pick data-testid="item-83921">Save</button>');
    expect(plan.candidates[0]).toMatchObject({ reason: expect.stringContaining('generated'), fragile: true, matchCount: 1 });
    expect(selected(plan).steps).toEqual([{ kind: 'role', role: 'button', name: 'Save' }]);
    expect(isSolid(plan)).toBe(true);
  });

  it('falls to a unique id when the role and name are shared with another element', () => {
    const plan = capture('<button>Save</button><button data-pick id="second">Save</button>');
    expect(byReason(plan, 'Exact role and accessible name')?.matchCount).toBe(2);
    expect(selected(plan)).toMatchObject({ reason: 'Stable element ID', matchCount: 1 });
  });

  it('drops a candidate that finds a different element, such as the inner span that holds the text', () => {
    const plan = capture('<div data-pick><span>Upgrade</span></div>');
    expect(byReason(plan, 'Exact visible text')).toBeUndefined();
    expect(plan.candidates.every((c) => matchSteps(c.steps).includes(document.querySelector('[data-pick]')!))).toBe(true);
  });

  it('records no candidate for an element that is not in the document', () => {
    const plan = captureLocator(document.createElement('button'), 'doc');
    expect(plan).toMatchObject({ candidates: [], selectedId: '', selector: '' });
    expect(isSolid(plan)).toBe(false);
  });

  it('scopes to a named dialog, form or region when the name alone is shared', () => {
    const plan = capture('<div role="dialog" aria-label="Edit user"><button data-pick>Save</button></div><button>Save</button>');
    expect(byReason(plan, 'Scoped to a named container or stable row')?.steps).toEqual([
      { kind: 'role', role: 'dialog', name: 'Edit user' },
      { kind: 'role', role: 'button', name: 'Save' },
    ]);
    expect(selected(plan)).toMatchObject({ reason: 'Scoped to a named container or stable row', matchCount: 1 });
  });

  it('records the label of a field named by aria-label', () => {
    const plan = capture('<input data-pick aria-label="Search">');
    expect(byReason(plan, 'Associated label')?.steps).toEqual([{ kind: 'label', value: 'Search' }]);
  });

  it('ends with the DOM position, marked fragile, when nothing else names the element', () => {
    const plan = capture('<ul><li></li><li data-pick></li></ul>');
    expect(plan.candidates).toHaveLength(1);
    expect(selected(plan)).toMatchObject({ fragile: true, matchCount: 1, reason: expect.stringContaining('DOM position fallback') });
    expect(selected(plan).steps).toEqual([{ kind: 'css', value: 'li:nth-of-type(2)' }]);
    expect(isSolid(plan)).toBe(false);
  });

  it('starts a position path at the nearest stable ancestor id when the path alone is ambiguous', () => {
    const plan = capture('<div id="app"><ul><li data-pick></li><li></li></ul></div><ul><li></li><li></li></ul>');
    expect(selected(plan).steps).toEqual([{ kind: 'css', value: '#app > ul > li:nth-of-type(1)' }]);
    expect(selected(plan).matchCount).toBe(1);
  });
});

describe('text that holds data is fragile', () => {
  it.each([['Order 12345'], ['Ticket A12345'], ['Due 2024-05-01'], ['Total $12.50'], ['Paid on 01/02/2024'], ['Due 1.2.24'], ['Total 12.50'], ['Mail me@example.com']])('flags %s', (name) => {
    const plan = capture(`<button data-pick>${name}</button>`);
    const option = byReason(plan, DATA_DEPENDENT_REASON) as LocatorOption;
    expect(option.fragile).toBe(true);
    expect(isSolid(plan)).toBe(false);
  });

  it.each([['Step 2 of 3'], ['Plan 2025'], ['Save 1999'], ['Class of 2030'], ['Hits of the 1990s']])('does not flag %s', (name) => {
    expect(byReason(capture(`<button data-pick>${name}</button>`), DATA_DEPENDENT_REASON)).toBeUndefined();
  });

  it('keeps a test id that holds an email address: it is the developer\'s anchor and survives a text change', () => {
    const plan = capture('<button data-pick data-testid="row-me@example.com">Save</button>');
    expect(plan.candidates[0]).toMatchObject({ steps: [{ kind: 'testId', value: 'row-me@example.com' }], fragile: false, reason: 'Explicit test ID' });
    expect(selected(plan)).toBe(plan.candidates[0]);
  });

  it('keeps a placeholder that looks like an email, as it is fixed example text', () => {
    const plan = capture('<input data-pick placeholder="name@example.com">');
    expect(byReason(plan, 'Exact placeholder')).toMatchObject({ fragile: false });
  });

  it('does not read a version or a file name as an email address', () => {
    expect(byReason(capture('<button data-pick>Install pkg@1.0.0</button>'), DATA_DEPENDENT_REASON)).toBeUndefined();
  });

  it.each([['Order 1987'], ['Order #2048'], ['Invoice 1999'], ['Ticket-2001'], ['FY2025']])('flags %s: a record word, a # or letters beside a year-like number make it data', (name) => {
    expect(byReason(capture(`<button data-pick>${name}</button>`), DATA_DEPENDENT_REASON)?.fragile).toBe(true);
  });

  it('does not offer an attribute that holds a date, an amount or a record number', () => {
    expect(byReason(capture('<button data-pick aria-label="Payment due on 12/05/2025"><svg></svg></button>'), 'Exact aria-label')).toBeUndefined();
    expect(byReason(capture('<div data-pick title="Invoice dated 2025-01-15">x</div>'), 'Exact title')).toBeUndefined();
    expect(byReason(capture('<div data-pick title="Total $12.50">x</div>'), 'Exact title')).toBeUndefined();
    expect(byReason(capture('<div data-pick title="Order 1987">x</div>'), 'Exact title')).toBeUndefined();
    expect(byReason(capture('<div data-pick title="Plan 2025">x</div>'), 'Exact title')).toBeDefined();
  });

  it('flags a test id that holds a date, and keeps one that holds a bare year', () => {
    expect(capture('<button data-pick data-testid="day-2025-01-15">15</button>').candidates[0]).toMatchObject({ fragile: true, reason: expect.stringContaining('generated') });
    expect(capture('<button data-pick data-testid="year-2025">2025</button>').candidates[0]).toMatchObject({ fragile: false, reason: 'Explicit test ID' });
  });

  it('keeps a test attribute that holds an email, as it does a test id', () => {
    const plan = capture('<button data-pick data-cy="row-me@example.com">Save</button>');
    expect(plan.candidates[0]).toMatchObject({ reason: 'Explicit test attribute', fragile: false });
  });

  it('reads a year the same way in a test id as in text', () => {
    expect(capture('<button data-pick data-testid="plan-2025">Plan</button>').candidates[0]).toMatchObject({ reason: 'Explicit test ID', fragile: false });
    expect(capture('<button data-pick data-testid="order-1987">Plan</button>').candidates[0]).toMatchObject({ fragile: true, reason: expect.stringContaining('generated') });
    expect(capture('<button data-pick data-testid="item-83921">Plan</button>').candidates[0]).toMatchObject({ fragile: true });
  });

  it('flags a number of five digits that starts like a year', () => {
    expect(byReason(capture('<button data-pick>Order 20251</button>'), DATA_DEPENDENT_REASON)?.fragile).toBe(true);
  });

  it('flags an email address in an attribute value too, and selects a stable candidate instead', () => {
    const plan = capture('<button data-pick aria-label="me@example.com" data-testid="account-menu">Account</button>');
    const attribute = plan.candidates.find((c) => c.steps.some((st) => st.kind === 'css' && st.value.includes('aria-label')));
    expect(attribute).toMatchObject({ fragile: true, reason: DATA_DEPENDENT_REASON });
    expect(selected(plan).steps).toEqual([{ kind: 'testId', value: 'account-menu' }]);
  });
});

describe('matchSteps', () => {
  it('matches each step kind', () => {
    document.body.innerHTML = `
      <button data-testid="go">Go</button>
      <label>Name <input placeholder="Full name"></label>
      <div class="note">Hello <b>there</b></div>`;
    expect(matchSteps([{ kind: 'testId', value: 'go' }])).toHaveLength(1);
    expect(matchSteps([{ kind: 'role', role: 'button', name: 'Go' }])).toHaveLength(1);
    expect(matchSteps([{ kind: 'placeholder', value: 'Full name' }])).toHaveLength(1);
    expect(matchSteps([{ kind: 'label', value: 'Name' }])).toHaveLength(1);
    expect(matchSteps([{ kind: 'css', value: '.note' }])).toHaveLength(1);
    expect(matchSteps([{ kind: 'text', value: 'there' }])).toHaveLength(1);
  });

  it('matches exact text only, and the innermost element holding it', () => {
    document.body.innerHTML = '<div id="outer"><span id="inner">Hi</span></div><p>Hi there</p>';
    expect(matchSteps([{ kind: 'text', value: 'Hi' }]).map((el) => el.id)).toEqual(['inner']);
  });

  it('matches nothing, and does not throw, for a selector that is not valid CSS', () => {
    document.body.innerHTML = '<div></div>';
    expect(matchSteps([{ kind: 'css', value: '[' }])).toEqual([]);
  });

  it('ignores an element that is hidden from the accessibility tree', () => {
    // A name can survive on a hidden element (aria-hidden keeps it), so the name alone does not exclude it.
    document.body.innerHTML = '<div aria-hidden="true"><button>Save</button></div><button>Save</button>';
    expect(matchSteps([{ kind: 'role', role: 'button', name: 'Save' }])).toHaveLength(1);
  });

  it('narrows step by step, so a scope limits what follows', () => {
    document.body.innerHTML = '<section id="a"><button>Edit</button></section><section id="b"><button>Edit</button></section>';
    const found = matchSteps([{ kind: 'css', value: '#a' }, { kind: 'role', role: 'button', name: 'Edit' }]);
    expect(found).toHaveLength(1);
    expect(found[0]!.closest('section')!.id).toBe('a');
  });

  it('matches nothing when a scope step finds nothing', () => {
    document.body.innerHTML = '<button>Edit</button>';
    expect(matchSteps([{ kind: 'css', value: '#missing' }, { kind: 'role', role: 'button', name: 'Edit' }])).toEqual([]);
  });

  it('looks inside open shadow roots', () => {
    document.body.innerHTML = '<my-card></my-card>';
    document.querySelector('my-card')!.attachShadow({ mode: 'open' }).innerHTML = '<button>Buy</button>';
    expect(matchSteps([{ kind: 'role', role: 'button', name: 'Buy' }])).toHaveLength(1);
  });
});

describe('canHostShadow', () => {
  it.each([['my-widget', true], ['div', true], ['section', true], ['span', true], ['button', false], ['input', false], ['a', false]])('%s -> %s', (tag, expected) => {
    expect(canHostShadow(document.createElement(tag))).toBe(expected);
  });
});

describe('isSolid', () => {
  const plan = (option: Partial<LocatorOption>, selectedId = 'c'): LocatorPlan => ({
    version: 1, selector: '', frames: [], documentId: 'doc', selectedId,
    candidates: [{ id: 'c', steps: [], matchCount: 1, fragile: false, reason: '', ...option }],
  });
  it('is true for one match that is not fragile', () => expect(isSolid(plan({}))).toBe(true));
  it('is false for a fragile candidate', () => expect(isSolid(plan({ fragile: true }))).toBe(false));
  it('is false when the candidate matches several elements, or none', () => {
    expect(isSolid(plan({ matchCount: 2 }))).toBe(false);
    expect(isSolid(plan({ matchCount: 0 }))).toBe(false);
  });
  it('is false when nothing is selected', () => expect(isSolid(plan({}, 'missing'))).toBe(false));
});

describe('frames', () => {
  it('has no frames and nothing unsupported in the top document', () => {
    const plan = capture('<button data-pick>Save</button>');
    expect(plan).toMatchObject({ version: 1, frames: [], documentId: 'doc' });
    expect(plan.unsupported).toBeUndefined();
    expect(plan.closedShadow).toBeUndefined();
  });

  it('records the path of a same-origin iframe around the element', () => {
    document.body.innerHTML = '<iframe id="pay"></iframe>';
    const inner = (document.getElementById('pay') as HTMLIFrameElement).contentDocument!;
    inner.body.innerHTML = '<button data-pick>Pay</button>';
    const plan = captureLocator(inner.querySelector('[data-pick]')!, 'doc');
    expect(plan.frames).toEqual(['#pay']);
    expect(plan.unsupported).toBeUndefined();
    expect(selected(plan).steps).toEqual([{ kind: 'role', role: 'button', name: 'Pay' }]);
  });
});

describe('a frame whose parent cannot be read', () => {
  it('marks the step unsupported instead of guessing a frame path', () => {
    document.body.innerHTML = '<iframe id="pay"></iframe>';
    const frame = (document.getElementById('pay') as HTMLIFrameElement).contentWindow!;
    const inner = frame.document;
    inner.body.innerHTML = '<button data-pick>Pay</button>';
    // A cross-origin parent hides the <iframe> element from the frame inside it.
    Object.defineProperty(frame, 'frameElement', { value: null });
    const plan = captureLocator(inner.querySelector('[data-pick]')!, 'doc');
    expect(plan.unsupported).toBe('Cross-origin frame ancestry cannot be verified. Review frame context before replay.');
    expect(plan.frames).toEqual([]);
  });
});

describe('frames that need care', () => {
  it('has no frame path when the iframe element cannot be found again in its page', () => {
    document.body.innerHTML = '<iframe id="real"></iframe><iframe></iframe>';
    const frame = (document.getElementById('real') as HTMLIFrameElement).contentWindow!;
    frame.document.body.innerHTML = '<button data-pick>Pay</button>';
    // The frame element sits in a tree of its own, as an iframe inside a shadow root does: its path is "iframe",
    // which finds two elements in the page.
    const detached = document.createElement('div');
    detached.innerHTML = '<iframe></iframe>';
    Object.defineProperty(frame, 'frameElement', { value: detached.firstElementChild });
    const plan = captureLocator(frame.document.querySelector('[data-pick]')!, 'doc');
    expect(plan.unsupported).toBe('Frame locator is ambiguous.');
    expect(plan.frames).toEqual([]);
  });

  it('records the frame by its name when the parent is another origin', () => {
    document.body.innerHTML = '<button data-pick>Pay</button>';
    // jsdom cannot make a frame with a real origin, so the window of this document is replaced by a stand-in.
    const top = {} as Window & { top: Window };
    top.top = top;
    const standIn = { frameElement: null, name: 'stripe-card', location: { origin: 'https://pay.example' }, parent: top, top, getComputedStyle: window.getComputedStyle.bind(window) };
    Object.defineProperty(document, 'defaultView', { value: standIn, configurable: true });
    try {
      const plan = captureLocator(document.querySelector('[data-pick]')!, 'doc');
      expect(plan.frames).toEqual(['iframe[name="stripe-card"]']);
      expect(plan.unsupported).toBeUndefined();
    } finally {
      delete (document as { defaultView?: unknown }).defaultView;
    }
  });
});

const PAY = 'iframe:is([src="https://pay.example"], [src^="https://pay.example/"], [src^="https://pay.example?"], [src^="https://pay.example#"])';

describe('crossOriginFrameSelector', () => {
  type Fake = { location: { origin: string }; name: string; parent: { frames: Fake[]; length: number } };
  const win = (origin: string | (() => never), name = ''): Fake => ({
    get location() { return { get origin(): string { return typeof origin === 'function' ? origin() : origin; } }; },
    name,
    parent: { frames: [], length: 0 },
  });
  const inParent = (frames: Fake[]) => {
    const parent = { frames, length: frames.length };
    for (const f of frames) f.parent = parent;
    return parent;
  };
  const asWindow = (w: Fake) => w as unknown as Window;
  const unreadable = (): never => { throw new Error('cross-origin'); };

  it('names the frame by its name when the name has no digits', () => {
    const w = win('https://pay.example', 'stripe-card');
    inParent([w]);
    expect(crossOriginFrameSelector(asWindow(w))).toBe('iframe[name="stripe-card"]');
  });

  it('matches the frames of that origin only: not another port, a longer host or a lookalike', () => {
    document.body.innerHTML = [
      'https://pay.example', 'https://pay.example/a', 'https://pay.example?x=1', 'https://pay.example#h',
      'https://pay.example:8443/b', 'https://pay.example.evil.test/c', 'https://pay.examples/d',
    ].map((src) => `<iframe src="${src}"></iframe>`).join('');
    const w = win('https://pay.example');
    inParent([w]);
    const selector = crossOriginFrameSelector(asWindow(w))!.split(' >> ')[0]!;
    expect(Array.from(document.querySelectorAll(selector), (el) => el.getAttribute('src'))).toEqual([
      'https://pay.example', 'https://pay.example/a', 'https://pay.example?x=1', 'https://pay.example#h',
    ]);
  });

  it('counts frames instead when the name is longer than 80 characters or carries a URL query', () => {
    for (const name of ['n'.repeat(81), 'https://x.test/p?token=abc']) {
      const w = win('https://pay.example', name);
      inParent([w]);
      expect(crossOriginFrameSelector(asWindow(w))).toBe(`${PAY} >> nth=0`);
    }
    const w = win('https://pay.example', 'n'.repeat(80));
    inParent([w]);
    expect(crossOriginFrameSelector(asWindow(w))).toBe(`iframe[name="${'n'.repeat(80)}"]`);
  });

  it('counts frames of the same origin when the name has digits or is empty', () => {
    const a = win('https://pay.example');
    const other = win('https://ads.example');
    const b = win('https://pay.example', '__frame_4821');
    inParent([a, other, b]);
    expect(crossOriginFrameSelector(asWindow(b))).toBe(`${PAY} >> nth=1`);
  });

  it('does not count a sibling it cannot read', () => {
    const hidden = win(unreadable);
    const target = win('https://pay.example');
    inParent([hidden, target]);
    expect(crossOriginFrameSelector(asWindow(target))).toBe(`${PAY} >> nth=0`);
  });

  it('gives up when the frame itself cannot be read, or has an opaque origin', () => {
    expect(crossOriginFrameSelector(asWindow(win(unreadable)))).toBeNull();
    expect(crossOriginFrameSelector(asWindow(win('null')))).toBeNull();
    expect(crossOriginFrameSelector(asWindow(win('')))).toBeNull();
  });

  it('gives up when the frame is not in its parent’s list', () => {
    const w = win('https://pay.example');
    inParent([win('https://pay.example')]);
    expect(crossOriginFrameSelector(asWindow(w))).toBeNull();
  });
});
