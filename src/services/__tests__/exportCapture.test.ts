import { describe, expect, it } from 'vitest';
import type { ActionItem, RecordingSession } from '../../types/session';
import { buildPlaywrightSpec } from '../exportService';

const session = { id: 's', origin: 'https://app.test', entryRoute: '/', targetLabel: 'App' } as unknown as RecordingSession;
const action = (over: Partial<ActionItem>): ActionItem => ({
  id: 'a', sessionId: 's', step: 1, kind: 'click', label: 'Click on "Chart"', timestamp: 1, selector: '#chart', durationMs: 0, result: 'Clicked', ...over,
});
const spec = (a: ActionItem) => buildPlaywrightSpec(session, [a], []);

describe('exported replay of the new captures', () => {
  it('clicks at the recorded point, with the right button for a right-click', () => {
    expect(spec(action({ position: { x: 0.25, y: 0.75 } }))).toContain('clickAt(page.locator("#chart"), { x: 0.25, y: 0.75 })');
    expect(spec(action({ label: 'Right-click on "Chart"', position: { x: 0.5, y: 0.5 } }))).toContain(", 'right')");
  });

  it('scrolls the list, or the page, before the step', () => {
    expect(spec(action({ scrollReveal: { container: '#list', direction: 'down' } }))).toContain('revealByScrolling(page.locator("#list"), page.locator("#chart"), \'down\')');
    expect(spec(action({ scrollReveal: { direction: 'up' } }))).toContain('revealByScrolling(page.locator(":root")');
  });

  it('types into a closed component by clicking its point first', () => {
    const out = spec(action({ kind: 'input', label: 'Enter "Pune" in "City" text box', inputValue: 'Pune', position: { x: 0.5, y: 0.5 } }));
    expect(out).toContain('typeAt(page.locator("#chart"), { x: 0.5, y: 0.5 }, "Pune")');
    expect(out).toContain('keyboard.insertText');
  });

  it('adds neither helper to an ordinary recording', () => {
    const plain = spec(action({}));
    expect(plain).not.toContain('clickAt');
    expect(plain).not.toContain('revealByScrolling');
  });
});

describe('time for a long test', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => action({ id: `a${i}`, step: i + 1, timestamp: (i + 1) * 1000 }));
  it('leaves a short test at the default time', () => {
    expect(buildPlaywrightSpec(session, many(20), [])).not.toContain('test.setTimeout');
  });
  it('gives a long test a budget that grows with its length', () => {
    expect(buildPlaywrightSpec(session, many(120), [])).toContain('test.setTimeout(260000);');
    expect(buildPlaywrightSpec(session, many(2000), [])).toContain('test.setTimeout(1800000);');
  });
});

describe('closed components', () => {
  const plan = (closedShadow?: true) => ({
    version: 1 as const, selector: 'role=button[name="Pay now"]', selectedId: 'c0', frames: [], documentId: 'd', closedShadow,
    candidates: [{ id: 'c0', matchCount: 1, fragile: false, reason: 'Exact role and accessible name', steps: [{ kind: 'css' as const, value: 'pay-widget' }, { kind: 'role' as const, role: 'button', name: 'Pay now' }] }],
  });
  const count = (text: string) => text.split('context.addInitScript').length - 1;

  it('opens closed roots once when a step needs it', () => {
    const out = buildPlaywrightSpec(session, [action({ locator: plan(true) }), action({ id: 'b', step: 2, locator: plan(true) })], []);
    expect(count(out)).toBe(1);
    expect(out).toContain("mode: 'open'");
    expect(out).toContain('.click()');
    expect(out).not.toContain('clickAt');
  });

  it('opens them for a checkpoint on its own', () => {
    const checkpoint = { id: 'k', sessionId: 's', step: 2, kind: 'visible', label: 'Visible', selector: '#x', timestamp: 2, locator: plan(true) } as never;
    expect(count(buildPlaywrightSpec(session, [action({})], [checkpoint]))).toBe(1);
  });

  it('writes nothing for ordinary steps', () => {
    expect(count(buildPlaywrightSpec(session, [action({ locator: plan() })], []))).toBe(0);
  });

  it('keeps the old point steps as they were', () => {
    const old = { ...plan(), unsupported: 'Closed shadow roots cannot be replayed with standard locators.' };
    const out = buildPlaywrightSpec(session, [action({ locator: old, position: { x: 0.5, y: 0.5 } })], []);
    expect(out).toContain('clickAt(');
    expect(count(out)).toBe(0);
  });

  it('renders a typed step as fill', () => {
    const out = buildPlaywrightSpec(session, [action({ kind: 'input', label: 'Enter "a" in "Card"', inputValue: 'a', locator: plan(true) })], []);
    expect(out).toContain('.fill(');
    expect(out).not.toContain('typeAt');
  });
});
