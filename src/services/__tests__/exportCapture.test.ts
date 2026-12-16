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
