import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CANVAS_GAP, MISSED_CLICK_GAP } from '../../content/gaps';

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

  it('warns once about canvas clicks', () => {
    document.body.innerHTML = '<canvas id="c"></canvas>';
    click('c');
    click('c');
    expect(gaps()).toEqual([CANVAS_GAP]);
    expect(sent.find((m) => m.type === 'BHRAMASTRA_CONTENT_GAP')).toMatchObject({ recordingId: 'rec', route: '/' });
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

  it('warns when the click changes the page', async () => {
    document.body.innerHTML = '<div id="d">Approve</div>';
    document.getElementById('d')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog" style="opacity:1">Approved</div>');
    });
    click('d');
    await vi.waitFor(() => expect(gaps()).toEqual([MISSED_CLICK_GAP]), { timeout: 6000 });
  }, 10_000);
});
