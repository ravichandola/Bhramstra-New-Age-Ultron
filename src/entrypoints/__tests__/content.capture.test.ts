import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CLOSED_SHADOW_GAP, MISSED_CLICK_GAP, PDF_GAP } from '../../content/gaps';

vi.mock('wxt/utils/define-content-script', () => ({ defineContentScript: (d: { main: () => void }) => d }));

const sent: Array<{ type: string; reason?: string; payload?: { kind: string; label: string; inputValue?: string } }> = [];
const actions = () => sent.filter((m) => m.type === 'BHRAMASTRA_CONTENT_ACTION').map((m) => m.payload!);
const gaps = () => sent.filter((m) => m.type === 'BHRAMASTRA_CONTENT_GAP').map((m) => m.reason);
const click = (id: string) => document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
const type = (id: string, text: string) => {
  const el = document.getElementById(id)!;
  el.textContent = text;
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new FocusEvent('blur'));
};

beforeAll(async () => {
  if (!globalThis.CSS?.escape) Object.assign(globalThis, { CSS: { escape: (v: string) => v.replace(/(["\\])/g, '\\$1') } });
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: vi.fn(async (message) => {
        sent.push(message);
        return message.type === 'BHRAMASTRA_GET_CAPTURE_STATE' ? { recordingId: 'rec' } : {};
      }),
      onMessage: { addListener: vi.fn() },
    },
  });
  // jsdom has no layout; give everything a size so visible page changes are seen.
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
  const script = (await import('../content')).default as unknown as { main: () => void };
  script.main();
  await Promise.resolve();
});

afterEach(async () => {
  vi.useRealTimers();
  // Let the previous step's outcome settle before the next test.
  await new Promise((resolve) => setTimeout(resolve, 0));
  sent.length = 0;
  document.body.innerHTML = '';
});

describe('content script capture', () => {
  it('does not record the Enter that confirms an IME candidate', () => {
    document.body.innerHTML = '<input id="q" aria-label="Search">';
    const press = (init: KeyboardEventInit) => document.getElementById('q')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, ...init }));
    press({ isComposing: true });
    press({ keyCode: 229 });
    expect(actions()).toEqual([]);
    press({});
    expect(actions()).toHaveLength(1);
  });

  it('records typing in a rich text editor as one input step', () => {
    document.body.innerHTML = '<div id="e" contenteditable="true" aria-label="Reply"></div>';
    type('e', 'hello world');
    expect(actions()).toEqual([expect.objectContaining({ kind: 'input', inputValue: 'hello world' })]);
    expect(actions()[0]!.label).toContain('"Reply"');
  });

  it('masks an editor that holds a secret', () => {
    document.body.innerHTML = '<div id="e" contenteditable="true" aria-label="API token"></div>';
    type('e', 'abc123');
    expect(JSON.stringify(actions())).not.toContain('abc123');
  });

  it('warns once about clicks inside a closed component it cannot read', () => {
    document.body.innerHTML = '<pay-button id="c"></pay-button>';
    click('c');
    click('c');
    expect(gaps()).toEqual([CLOSED_SHADOW_GAP]);
    expect(sent.find((m) => m.type === 'BHRAMASTRA_CONTENT_GAP')).toMatchObject({ recordingId: 'rec', route: '/' });
  });

  it('records the point clicked on a canvas', () => {
    document.body.innerHTML = '<canvas id="c"></canvas>';
    document.getElementById('c')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 25, clientY: 5, detail: 1 }));
    expect(actions()).toEqual([expect.objectContaining({ kind: 'click', position: { x: 0.25, y: 0.25 } })]);
  });

  it('records a button inside a shadow root from a click on its text', () => {
    document.body.innerHTML = '<div id="h" role="button" aria-label="Submit order"></div>';
    const root = document.getElementById('h')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<span>Submit</span>';
    root.querySelector('span')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(actions()).toHaveLength(1);
    expect(actions()[0]!.label).toContain('Submit order');
  });

  it('clicks the host, at the point, for a closed shadow root', () => {
    document.body.innerHTML = '<div id="h"></div>';
    const host = document.getElementById('h')!;
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<button>Pay now</button>';
    root.elementFromPoint = () => root.querySelector('button');
    Object.assign(chrome, { dom: { openOrClosedShadowRoot: (el: Element) => (el === host ? root : null) } });
    host.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 10 }));
    Object.assign(chrome, { dom: undefined });
    expect(actions()).toEqual([expect.objectContaining({ kind: 'click', position: { x: 0.5, y: 0.5 }, locator: expect.objectContaining({ unsupported: expect.stringContaining('closed shadow') }) })]);
    expect(actions()[0]!.label).toContain('Pay now');
  });

  it('records an option that is removed on press', async () => {
    document.body.innerHTML = '<div role="listbox"><div id="o" role="option">India</div></div>';
    const option = document.getElementById('o')!;
    option.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    option.remove();
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    await vi.waitFor(() => expect(actions()).toHaveLength(1));
    expect(actions()[0]!.label).toContain('India');
  });

  it('hovers the row first when CSS shows the button only on hover', () => {
    const style = document.createElement('style');
    style.textContent = '.act { display: none } .row:hover .act { display: inline }';
    document.head.appendChild(style);
    document.body.innerHTML = '<div class="row">Row 1 <span class="act"><button id="b">Delete</button></span></div>';
    click('b');
    style.remove();
    expect(actions().map((a) => a.kind)).toEqual(['hover', 'click']);
  });

  it('marks the step after a list renders new rows while scrolling', () => {
    document.body.innerHTML = '<div id="list"><button>Old</button></div>';
    const list = document.getElementById('list')!;
    list.scrollTop = 300;
    list.dispatchEvent(new Event('scroll'));
    list.insertAdjacentHTML('beforeend', '<button id="n">New row</button>');
    click('n');
    expect(actions()[0]).toMatchObject({ scrollReveal: { container: '#list', direction: expect.any(String) } });
  });
});

describe('unrecorded clicks', () => {
  // Waits out the outcome window of the steps recorded above.
  beforeAll(() => new Promise((resolve) => setTimeout(resolve, 5600)), 8000);

  it('stays quiet when nothing changes', async () => {
    document.body.innerHTML = '<div id="d">plain text</div>';
    click('d');
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(gaps()).toEqual([]);
    expect(actions()).toEqual([]);
  });

  const approve = (id: string) => document.getElementById(id)!.addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog" style="opacity:1">Approved</div>');
  });

  it('records a plain div as a step when the page reacts to it', async () => {
    document.body.innerHTML = '<div id="d">Approve</div>';
    approve('d');
    click('d');
    await vi.waitFor(() => expect(actions()).toHaveLength(1), { timeout: 3000 });
    expect(actions()[0]!.label).toContain('Approve');
    expect(gaps()).toEqual([]);
  }, 10_000);

  it('records it when only its own look changes', async () => {
    document.body.innerHTML = '<div id="d">Filter</div>';
    document.getElementById('d')!.addEventListener('click', (e) => (e.target as Element).classList.add('on'));
    click('d');
    await vi.waitFor(() => expect(actions()).toHaveLength(1), { timeout: 3000 });
  }, 10_000);

  it('warns, without a step, when a big block of text changes the page', async () => {
    // The dialog of the step above must not count as already open.
    await new Promise((resolve) => setTimeout(resolve, 5600));
    document.body.innerHTML = `<div id="d">${'long text '.repeat(20)}</div>`;
    approve('d');
    click('d');
    await vi.waitFor(() => expect(gaps()).toEqual([MISSED_CLICK_GAP]), { timeout: 3000 });
    expect(actions()).toEqual([]);
  }, 10_000);
});

describe('closed shadow fields and PDFs', () => {
  it('records typing inside a closed shadow root on its host', async () => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    sent.length = 0;
    document.body.innerHTML = '<div id="h"></div>';
    const host = document.getElementById('h')!;
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<input aria-label="City">';
    Object.assign(chrome, { dom: { openOrClosedShadowRoot: (el: Element) => (el === host ? root : null) } });
    host.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    const field = root.querySelector('input')!;
    field.value = 'Pune';
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    Object.assign(chrome, { dom: undefined });
    expect(actions()).toEqual([expect.objectContaining({ kind: 'input', inputValue: 'Pune', position: expect.anything(), locator: expect.objectContaining({ unsupported: expect.stringContaining('closed shadow') }) })]);
  });

  it('says when the page shows a PDF', () => {
    document.body.innerHTML = '<embed type="application/pdf"><button id="b">Next</button>';
    click('b');
    expect(gaps()).toEqual([PDF_GAP]);
  });

  describe('pointer gestures on a surface', () => {
    const pointer = (id: string, type: string, x: number, y: number, init: Record<string, unknown> = {}) => {
      const e = new MouseEvent(type, { bubbles: true, composed: true, clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1, ...init });
      Object.assign(e, { pointerId: 1, isPrimary: true, ...init });
      document.getElementById(id)!.dispatchEvent(e);
    };
    const drag = (id: string, from: [number, number], to: [number, number]) => {
      pointer(id, 'pointerdown', ...from);
      for (let i = 1; i <= 5; i += 1) pointer(id, 'pointermove', from[0] + ((to[0] - from[0]) * i) / 5, from[1] + ((to[1] - from[1]) * i) / 5);
      pointer(id, 'pointerup', ...to);
      document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: to[0], clientY: to[1], detail: 1 }));
    };

    it('records a drag on a canvas as one step with its path and no extra click', () => {
      document.body.innerHTML = '<canvas id="c" aria-label="Sales chart"></canvas>';
      drag('c', [10, 5], [80, 15]);
      const out = actions();
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ kind: 'click', label: expect.stringContaining('Drag on "Sales chart"'), position: { x: 0.8, y: 0.75 } });
      expect((out[0] as unknown as { gesture: { type: string; path: number[][] } }).gesture).toMatchObject({ type: 'path' });
    });

    it('leaves a tap as a click', () => {
      document.body.innerHTML = '<canvas id="c"></canvas>';
      // The previous test's drag holds clicks back for a moment.
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
      pointer('c', 'pointerdown', 25, 5);
      pointer('c', 'pointerup', 25, 5);
      document.getElementById('c')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 25, clientY: 5, detail: 1 }));
      expect(actions()).toHaveLength(1);
      expect(actions()[0]).not.toHaveProperty('gesture');
      vi.restoreAllMocks();
    });

    it('records nothing for a cancelled pointer', () => {
      document.body.innerHTML = '<canvas id="c"></canvas>';
      pointer('c', 'pointerdown', 10, 5);
      pointer('c', 'pointermove', 60, 10);
      pointer('c', 'pointercancel', 60, 10);
      pointer('c', 'pointerup', 60, 10);
      expect(actions()).toHaveLength(0);
    });

    it('marks a signature pad as personal', () => {
      document.body.innerHTML = '<canvas id="c" aria-label="Signature"></canvas>';
      drag('c', [10, 5], [80, 15]);
      expect((actions()[0] as unknown as { gesture: { personal?: boolean } }).gesture.personal).toBe(true);
    });

    it('still records a drag-library handle as a drop step', () => {
      document.body.innerHTML = '<div id="a" data-rbd-draggable-id="1" style="touch-action: none">Card</div><div id="z" aria-label="Done"></div>';
      Object.assign(document, { elementsFromPoint: () => [document.getElementById('z')] });
      pointer('a', 'pointerdown', 10, 5);
      pointer('a', 'pointermove', 60, 10);
      pointer('a', 'pointerup', 60, 10);
      expect(actions()).toHaveLength(1);
      expect(actions()[0]).toMatchObject({ label: expect.stringContaining('Drag') });
      expect(actions()[0]).not.toHaveProperty('gesture');
    });

    it('reports a gap once for a second pointer', () => {
      document.body.innerHTML = '<canvas id="c"></canvas>';
      pointer('c', 'pointerdown', 10, 5, { isPrimary: false, pointerId: 2 });
      pointer('c', 'pointerdown', 10, 5, { isPrimary: false, pointerId: 3 });
      expect(gaps()).toHaveLength(1);
    });

    it('merges wheel events into one zoom step', () => {
      vi.useFakeTimers();
      document.body.innerHTML = '<canvas id="c" aria-label="Map"></canvas>';
      for (let i = 0; i < 3; i += 1) document.getElementById('c')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX: 50, clientY: 10, deltaY: -100 }));
      vi.advanceTimersByTime(500);
      expect(actions()).toHaveLength(1);
      expect(actions()[0]).toMatchObject({ label: 'Zoom in on "Map"' });
      expect((actions()[0] as unknown as { gesture: { deltaY: number } }).gesture.deltaY).toBe(-300);
    });
  });
});
