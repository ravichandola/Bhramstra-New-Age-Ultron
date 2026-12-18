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
