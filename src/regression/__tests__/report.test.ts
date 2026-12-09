import { describe, expect, it } from 'vitest';
import { buildJUnit, buildRunHtml, buildRunJson, primaryScreenshot } from '../report';
import type { RegressionResult, RegressionRun } from '../types';

const res = (id: string, status: RegressionResult['status'], extra: Partial<RegressionResult> = {}): RegressionResult => ({
  testCaseId: id, title: `Test ${id}`, status, attempts: 1, durationMs: 1200, artifacts: [], ...extra,
});
const run = (results: RegressionResult[], extra: Partial<RegressionRun> = {}): RegressionRun => ({
  id: 'run-0123456789', suiteId: 'default-suite', startedAt: Date.UTC(2026, 0, 2, 3, 4), durationMs: 5000, baseUrl: 'https://staging.example.com', outcome: 'completed',
  summary: { total: results.length, passed: results.filter((r) => r.status === 'passed').length, failed: results.filter((r) => r.status === 'failed').length, flaky: results.filter((r) => r.status === 'flaky').length, skipped: 0 },
  results, ...extra,
});
const shot = (path: string, attempt = 0) => ({ kind: 'screenshot' as const, path, attempt });
const failing = res('f1', 'failed', {
  failedStep: 'Step 2: click button "Pay"', error: 'Error: expect(locator).toBeVisible() <script>alert(1)</script>', attempts: 2,
  artifacts: [shot('artifacts/f1-retry1/screenshot.jpeg', 1), shot('artifacts/f1/screenshot.jpeg', 0), { kind: 'trace', path: 'artifacts/f1/trace.zip', attempt: 0 }],
  coverage: { steps: 4, asserted: 1 },
});
const results = [res('p1', 'passed', { coverage: { steps: 3, asserted: 3 } }), failing, res('x1', 'flaky', { attempts: 2 })];

describe('primaryScreenshot', () => {
  it('prefers the first failed attempt', () => {
    expect(primaryScreenshot(failing)?.path).toBe('artifacts/f1/screenshot.jpeg');
    expect(primaryScreenshot(res('p', 'passed'))).toBeUndefined();
  });
});

describe('buildRunHtml', () => {
  const html = buildRunHtml({
    run: run(results), suiteName: 'Regression suite',
    screenshots: { 'artifacts/f1/screenshot.jpeg': 'data:image/jpeg;base64,QUJD' },
    contexts: { f1: { url: 'https://staging.example.com/pay', consoleErrors: ['TypeError: x is undefined'], failedRequests: ['POST /api/pay -> 500'], aria: '- button "Pay"' } },
  });

  it('shows totals, the verdict and the coverage meter', () => {
    expect(html).toContain('1 of 3 tests failed');
    expect(html).toMatch(/data-testid="coverage-kpi"><div class="n">57%/);
    expect(html).toContain('Regression report');
  });
  it('embeds the failing screenshot with its step, error and evidence', () => {
    expect(html).toContain('src="data:image/jpeg;base64,QUJD"');
    expect(html).toContain('Step 2: click button &quot;Pay&quot;');
    expect(html).toContain('POST /api/pay -&gt; 500');
    expect(html).toContain('TypeError: x is undefined');
    expect(html).toContain('npx playwright show-trace');
  });
  it('escapes everything it prints', () => {
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
  it('embeds at most the configured number of screenshots and links the rest', () => {
    const many = Array.from({ length: 4 }, (_, i) => res(`m${i}`, 'failed', { artifacts: [shot(`artifacts/m${i}/s.jpeg`)] }));
    const screenshots = Object.fromEntries(many.map((r) => [r.artifacts[0]!.path, 'data:image/jpeg;base64,QQ==']));
    const out = buildRunHtml({ run: run(many), suiteName: 'S', screenshots, maxEmbedded: 2 });
    expect((out.match(/src="data:image\/jpeg/g) ?? []).length).toBe(2);
    expect(out).toContain('Screenshot not embedded');
    expect(out).toContain('artifacts/m3/s.jpeg');
  });
  it('says what changed since the previous run', () => {
    const prev = run([res('p1', 'failed'), res('f1', 'passed')]);
    const out = buildRunHtml({ run: run(results), suiteName: 'S', previous: prev });
    expect(out).toContain('What changed since the previous run');
    expect(out).toMatch(/Newly failing \(1\)<\/h3><ul><li>Test f1/);
    expect(out).toMatch(/Fixed \(1\)<\/h3><ul><li>Test p1/);
  });
  it('is one self-contained file with no external assets', () => {
    expect(html).not.toMatch(/<link |src="https?:|href="https?:/);
  });
  it('warns when few steps have a check and handles an all-passing run', () => {
    expect(buildRunHtml({ run: run([res('a', 'passed', { coverage: { steps: 10, asserted: 1 } })]), suiteName: 'S' })).toContain('Few steps have a real check');
    const ok = buildRunHtml({ run: run([res('a', 'passed')]), suiteName: 'S' });
    expect(ok).toContain('All 1 tests passed');
    expect(ok).toContain('No failures in this run.');
  });
  it('shows an error run and a stopped run clearly', () => {
    expect(buildRunHtml({ run: run([], { outcome: 'error', errorMessage: 'Sign-in failed' }), suiteName: 'S' })).toContain('The run could not finish');
    expect(buildRunHtml({ run: run(results, { outcome: 'stopped' }), suiteName: 'S' })).toContain('The run was stopped');
  });
});

describe('buildRunJson', () => {
  const json = JSON.parse(buildRunJson({ run: run(results), suiteName: 'Regression suite', generatedAt: new Date('2026-01-02T00:00:00Z') }));
  it('carries the summary, results and artifact paths only', () => {
    expect(json).toMatchObject({ schemaVersion: 1, suite: { name: 'Regression suite' }, run: { id: 'run-0123456789', outcome: 'completed', summary: { failed: 1, flaky: 1 } }, coverage: { steps: 7, asserted: 4 } });
    expect(json.results[1].artifacts[0]).toEqual({ kind: 'screenshot', path: 'artifacts/f1-retry1/screenshot.jpeg', attempt: 1 });
    expect(JSON.stringify(json)).not.toContain('base64');
  });
});

describe('buildJUnit', () => {
  const xmlText = buildJUnit({ run: run([...results, res('s1', 'skipped', { error: 'Stopped before this test ran.' })]), suiteName: 'Regression "suite"' });
  it('counts tests, failures and skips, and flags the failure with its message', () => {
    expect(xmlText).toContain('tests="4" failures="1" skipped="1"');
    expect(xmlText).toContain('<failure message="Step 2: click button &quot;Pay&quot;"');
    expect(xmlText).toContain('<skipped message="Stopped before this test ran."/>');
  });
  it('treats flaky as passed with a note, escapes markup and lists paths only', () => {
    expect(xmlText).toContain('flaky: passed on attempt 2');
    expect(xmlText).not.toContain('<script>');
    expect(xmlText).toContain('&lt;script&gt;');
    expect(xmlText).toContain('trace: artifacts/f1/trace.zip');
    expect(xmlText).toContain('name="Regression &quot;suite&quot;"');
  });
});

describe('step details in the reports', () => {
  const withSteps = res('s1', 'failed', {
    failedStep: 'Step 3: Check the total',
    error: 'boom',
    steps: [
      { title: 'Step 1: Open the cart', status: 'passed', durationMs: 40, type: 'action', action: 'Open the cart' },
      { title: 'Step 2: Enter the coupon', status: 'passed', durationMs: 90, type: 'action', action: 'Enter the "Coupon" field', data: 'SAVE10 <b>', expected: 'The discount line appears' },
      { title: 'Step 3: Check the total', status: 'failed', durationMs: 5000, type: 'check', action: 'Check the page', verify: 'Text equals: $90.00', expected: 'The total is reduced by 10%' },
      { title: 'Step 4: Pay', status: 'not-run', type: 'action', action: 'Click "Pay"' },
      { title: 'Safety checks', status: 'not-run', type: 'safety', action: 'Watch the page while the test runs', expected: 'No page error' },
    ],
  });
  const old = res('s2', 'passed', { steps: [{ title: 'Step 1: open', status: 'passed' }] });
  const input = { run: run([withSteps, old, res('s3', 'skipped')]), suiteName: 'S' };

  it('shows each step with what was done, the data used, what was expected and the result', () => {
    const html = buildRunHtml(input);
    expect(html).toContain('Steps (5)');
    expect(html).toContain('<th>Data used</th><th>Expected</th><th>Result</th>');
    const row2 = html.match(/<tr data-step="2"[\s\S]*?<\/tr>/)![0];
    expect(row2).toContain('Enter the &quot;Coupon&quot; field');
    expect(row2).toContain('<code>SAVE10 &lt;b&gt;</code>');
    expect(row2).toContain('The discount line appears');
    expect(row2).toContain('Done');
    const row3 = html.match(/<tr data-step="3"[\s\S]*?<\/tr>/)![0];
    expect(row3).toContain('Checks: Text equals: $90.00');
    expect(row3).toContain('The total is reduced by 10%');
    expect(row3).toContain('Not met');
    expect(html).toContain('2 steps did not run because an earlier step failed.');
    expect(html.match(/data-testid="steps-s1"/g)).toHaveLength(2);
  });

  it('says Verified for a check that held, Not run for a step that never started, and keeps old runs readable', () => {
    const html = buildRunHtml({ run: run([res('p', 'passed', { steps: [{ title: 't', status: 'passed', type: 'check', action: 'Check the page', verify: 'Visible: Pay' }, { title: 'u', status: 'not-run', type: 'action', action: 'Next' }] }), old]), suiteName: 'S' });
    expect(html).toContain('Verified');
    expect(html).toContain('Not run');
    expect(html).toContain('Steps (1)');
    expect(html).toContain('<td>1</td><td>Step 1: open</td><td>—</td><td>—</td>');
  });

  it('escapes every field', () => {
    const html = buildRunHtml(input);
    expect(html).not.toContain('SAVE10 <b>');
    expect(html).toContain('SAVE10 &lt;b&gt;');
  });

  it('puts the details in the JSON and leaves steps out for a test that ran none', () => {
    const json = JSON.parse(buildRunJson(input));
    expect(json.results[0].steps).toEqual(withSteps.steps);
    expect(json.results[2]).not.toHaveProperty('steps');
  });

  it('writes one line per step with result, action, data and expectation into the JUnit system-out', () => {
    const xml = buildJUnit(input);
    expect(xml).toContain('step Done: Enter the &quot;Coupon&quot; field | data: SAVE10 &lt;b&gt; | expected: The discount line appears (90 ms)');
    expect(xml).toContain('step Not met: Check the page | checks: Text equals: $90.00 | expected: The total is reduced by 10% (5.0 s)');
    expect(xml).toContain('step Not run: Click &quot;Pay&quot;');
  });
});
