import { describe, expect, it } from 'vitest';
import { collectFailures } from '../failures';
import { buildBugFacts, buildBugReport, bugReportMarkdown, draftFromFacts, type BugContext } from '../report';

const session = { targetLabel: 'Shop', origin: 'shop.test', baseUrl: 'https://shop.test', entryRoute: '/', gaps: [] as any[] };
const act = (step: number, over: any = {}): any => ({
  id: `a${step}`, sessionId: 's', step, kind: 'click', label: `Click on "Btn ${step}" button`, timestamp: step * 1000,
  selector: '#x', durationMs: 0, result: '', ...over,
});
const actions = [act(1), act(2, { aiLabel: 'Open the cart', pageName: 'Cart' }), act(3), act(4)];
const cp = (over: any = {}): any => ({
  id: 'c1', sessionId: 's', kind: 'text_equals', selector: '#total', expectedValue: '$20', actualValue: '$0',
  status: 'fail', createdAt: 2500, pageName: 'Cart', ...over,
});

describe('collectFailures', () => {
  it('lists failed checkpoints and a failed replay, ignoring passes', () => {
    const replay = { passed: false, error: 'Timeout 5000ms', steps: [{ title: '[Cart] Step 3: Click on "Pay" button', status: 'failed' as const }] };
    const failures = collectFailures([cp(), cp({ id: 'c2', status: 'pass' })], replay);
    expect(failures.map((f) => f.label)).toEqual([
      'Checkpoint failed: element `#total` shows "$20"',
      'Replay failed at: Click on "Pay" button',
    ]);
    expect(failures[1]?.source).toMatchObject({ kind: 'replay', stepNumber: 3 });
    expect(collectFailures([], { passed: true, steps: [] })).toEqual([]);
    expect(collectFailures([], null)).toEqual([]);
  });
});

describe('buildBugReport', () => {
  const ctxFor = (failure: any, over: Partial<BugContext> = {}): BugContext => ({ failure, session, actions, refs: [], ...over });

  it('reports a failed checkpoint with only the steps recorded before it', () => {
    const [failure] = collectFailures([cp()], null);
    const report = buildBugReport(ctxFor(failure!, { browser: 'Chrome 148', date: '2026-12-09' }));
    expect(report.steps).toEqual(['Open https://shop.test/', 'Click on "Btn 1" button', '[Cart] Open the cart']);
    expect(report.expected).toBe('Element `#total` shows "$20".');
    expect(report.actual).toBe('$0.');
    expect(report.title).toBe('Cart: element `#total` shows "$20" (found: $0)');
    expect(report.environment).toEqual([['App', 'Shop (shop.test)'], ['Page', 'Cart'], ['Browser', 'Chrome 148'], ['Reported', '2026-12-09']]);
  });

  it('links the shared test case when the recording was shared with the team', () => {
    const [failure] = collectFailures([cp()], null);
    const linked = buildBugReport(ctxFor(failure!, { sharedCase: { title: 'Pay for the cart', url: 'https://admin.acme.test/#/case/w1/tc-1' } }));
    expect(linked.environment.at(-1)).toEqual(['Test case', 'Pay for the cart (https://admin.acme.test/#/case/w1/tc-1)']);
    expect(bugReportMarkdown(linked)).toContain('- **Test case:** Pay for the cart (https://admin.acme.test/#/case/w1/tc-1)');
    const noConsole = buildBugReport(ctxFor(failure!, { sharedCase: { title: 'Pay for the cart', url: null } }));
    expect(noConsole.environment.at(-1)).toEqual(['Test case', 'Pay for the cart (shared with your team workspace)']);
    expect(buildBugReport(ctxFor(failure!)).environment.some(([k]) => k === 'Test case')).toBe(false);
  });

  it('reports a replay failure up to the failing step, with its locator and scrubbed error', () => {
    const locator: any = { version: 1, selector: '', selectedId: 'c0', frames: [], documentId: 'd', candidates: [{ id: 'c0', steps: [{ kind: 'testId', value: 'pay' }], matchCount: 1, fragile: false, reason: '' }] };
    const withLocator = [...actions.slice(0, 2), act(3, { locator }), act(4)];
    const [failure] = collectFailures([], {
      passed: false,
      steps: [{ title: 'Step 3: Click on "Pay" button', status: 'failed' }],
      error: '\u001b[31mTimeoutError\u001b[0m: fill TEST 4111 at https://shop.test/pay?token=abc#x\nmore',
    });
    const report = buildBugReport(ctxFor(failure!, { actions: withLocator, refs: [{ value: '4111', ref: 'TEST_DATA.card' }] }));
    expect(report.steps).toHaveLength(4); // open + steps 1..3
    expect(report.details).toContain('Failing locator: `page.getByTestId("pay")`');
    expect(report.error).toContain('TEST_DATA.card');
    expect(report.error).not.toContain('4111');
    expect(report.error).not.toContain('token=abc');
    expect(report.error).not.toContain('\u001b');
    expect(report.actual).toContain('TimeoutError');
    expect(report.actual).not.toContain('more');
  });

  it('uses an AI draft for the wording but keeps the rule-built steps', () => {
    const [failure] = collectFailures([cp()], null);
    const draft = { title: 'Cart total shows $0', expected: 'Total is $20.', actual: 'Total is $0.' };
    const report = buildBugReport(ctxFor(failure!), draft);
    expect(report).toMatchObject(draft);
    expect(report.steps).toHaveLength(3);
  });

  it('includes off-app warnings and renders Markdown', () => {
    const [failure] = collectFailures([cp()], null);
    const report = buildBugReport(ctxFor(failure!, { session: { ...session, gaps: [{ reason: 'Left the app  to https://x.dev', externalOrigin: 'https://x.dev' }] } as any }));
    const md = bugReportMarkdown(report);
    expect(md).toContain('## Steps to reproduce\n1. Open https://shop.test/');
    expect(md).toContain('## Expected result\nElement `#total` shows "$20".');
    expect(md).toContain('- Note: Left the app to https://x.dev');
    expect(md).not.toContain('### Error output');
  });
});

describe('buildBugFacts / draftFromFacts', () => {
  it('limits steps to the last few and mirrors the plain draft', () => {
    const many = Array.from({ length: 20 }, (_, i) => act(i + 1, { timestamp: i }));
    const [failure] = collectFailures([cp({ createdAt: 1e9 })], null);
    const facts = buildBugFacts({ failure: failure!, session, actions: many, refs: [] });
    expect(facts.recentSteps).toHaveLength(8);
    expect(facts.recentSteps.at(-1)).toContain('Btn 20');
    expect(draftFromFacts(facts).expected).toBe('Element `#total` shows "$20".');
  });
});
