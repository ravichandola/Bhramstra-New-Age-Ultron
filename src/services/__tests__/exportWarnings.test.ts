import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec, buildTestCaseHtml, buildTestStepsMarkdown } from '../exportService';

const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
const plan = (matchCount: number, fragile = false, unsupported?: string): any => ({
  version: 1,
  selector: '',
  selectedId: 'c0',
  frames: [],
  documentId: 'd',
  unsupported,
  candidates: [{ id: 'c0', steps: [{ kind: 'testId', value: 'go' }], matchCount, fragile, reason: '' }],
});
const act = (step: number, locator?: any): any => ({
  id: `a${step}`, sessionId: 's', step, kind: 'click', label: `Click ${step}`, timestamp: 0,
  selector: '#x', durationMs: 0, result: 'Clicked', locator,
});

describe('export warnings', () => {
  const actions = [act(1, plan(3)), act(2, plan(1, true)), act(3, plan(1))];

  it('keeps the spec runnable and marks risky steps instead of throwing', () => {
    const pw = buildPlaywrightSpec(session, actions, []);
    expect(pw).not.toContain('throw new Error');
    expect(pw).toContain('test.step("⚠ Step 1: Click 1"');
    expect(pw).toContain('// WARNING: Locator matched 3 elements');
    expect(pw).toContain('test.step("⚠ Step 2: Click 2"');
    expect(pw).toContain('// WARNING: Positional CSS locator');
    expect(pw).toContain('test.step("Step 3: Click 3"');
    expect(pw).toContain('page.getByTestId("go").click()');
  });

  it('marks the same steps in the Markdown export', () => {
    const md = buildTestStepsMarkdown(session, actions, []);
    expect(md).toContain('⚠ Click 1');
    expect(md).toContain('⚠ Click 2');
    expect(md).not.toContain('⚠ Click 3');
  });
});

describe('external-origin warning', () => {
  const ext = { ...act(1, plan(1)), externalOrigin: 'https://docs.other.com', result: 'Clicked link "Docs" (opens in new tab)' };
  const actions = [ext, act(2, plan(1))];

  it('flags a step that leaves the app, in the spec and in the Markdown', () => {
    const pw = buildPlaywrightSpec(session, actions, []);
    expect(pw).toContain('test.step("⚠ Step 1: Click 1"');
    expect(pw).toContain('// WARNING: External origin: opens https://docs.other.com');
    expect(pw).toContain('test.step("Step 2: Click 2"');
    expect(buildTestStepsMarkdown(session, actions, [])).toContain('External origin: opens https://docs.other.com');
  });
});

describe('AI step names', () => {
  it('uses aiLabel in every export while the recorded label keeps driving the code', () => {
    const base = { ...act(1, plan(1)), label: 'Double-click on "Row" element', aiLabel: 'Open the first order' };
    const pw = buildPlaywrightSpec(session, [base], []);
    expect(pw).toContain('test.step("Step 1: Open the first order"');
    expect(buildTestStepsMarkdown(session, [base], [])).toContain('| Open the first order |');
  });

  it('falls back to the recorded label when there is no aiLabel', () => {
    expect(buildPlaywrightSpec(session, [act(1, plan(1))], [])).toContain('test.step("Step 1: Click 1"');
  });
});

describe('AI session summary', () => {
  const ai = { ...session, aiSummary: { title: 'Pay For An Order', summary: 'Pays for the order.', tags: ['checkout', 'payments'] } };

  it('names the test, adds Playwright tags and a summary comment', () => {
    const pw = buildPlaywrightSpec(ai, [act(1, plan(1))], []);
    expect(pw).toContain('// Pays for the order.');
    expect(pw).toContain('test("Pay For An Order", { tag: ["@checkout","@payments"] }, async ({ page }) => {');
  });

  it('adds the title, summary and tags to the Markdown', () => {
    const md = buildTestStepsMarkdown(ai, [act(1, plan(1))], []);
    expect(md).toContain('# Test Case: Pay For An Order');
    expect(md).toContain('> Pays for the order.');
    expect(md).toContain('**Tags:** `checkout` `payments`');
  });

  it('keeps the original header and test name without a summary', () => {
    expect(buildPlaywrightSpec(session, [], [])).toContain('test("T journey", async ({ page }) => {');
    expect(buildTestStepsMarkdown(session, [], [])).toContain('# Test Case: T (x.test)');
  });

  it('renders a branded, self-contained HTML test case with escaped content, the warnings and the script', () => {
    const risky = [{ ...act(1, plan(3)), label: '<img src=x onerror=alert(1)>', result: 'Clicked' }, act(2)];
    const html = buildTestCaseHtml({ ...session, startedAt: 0, gaps: [] }, risky, [
      { id: 'c', sessionId: 's', kind: 'visible', selector: '#ok', expectedValue: 'visible', actualValue: 'visible', status: 'pass', createdAt: 0 } as any,
    ]);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Bhramastra');
    expect(html).toContain('Test steps');
    expect(html).toContain('Verification checkpoints');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('Locator matched 3 elements');
    expect(html).toContain('data-copy="spec"');
    expect(html).toContain("import { test, expect } from '@playwright/test';".replace(/'/g, '&#39;'));
    expect(html).not.toMatch(/https?:\/\/[^"' ]*\.(css|js)/);
  });
});
