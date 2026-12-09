import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec } from '../../services/exportService';
import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';
import { computeCoverage, lowCoverage, testCaseCoverage } from '../coverage';
import { buildRegressionSpec } from '../spec';

const session = {
  id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as RecordingSession;
const act = (o: Partial<ActionItem>): ActionItem => ({
  id: 'a', sessionId: 's1', step: 1, kind: 'click', label: 'button "Load"', timestamp: 1,
  selector: '[data-testid="load"]', durationMs: 0, result: 'Clicked', ...o,
});
const cp = { id: 'c1', sessionId: 's1', kind: 'visible', selector: '#h', expectedValue: '', actualValue: '', status: 'pass', createdAt: 5 } as CheckpointItem;

describe('regression spec options', () => {
  it('leaves a plain export unchanged', () => {
    const plain = buildPlaywrightSpec(session, [act({})], []);
    expect(plain).not.toContain('problems');
    expect(plain).not.toContain('dialog');
    expect(plain).toContain(`import { test, expect } from '@playwright/test';`);
  });

  it('adds the safety net, dialog handling and coverage annotation', () => {
    const spec = buildPlaywrightSpec(session, [act({})], [], { regression: true, title: 'My test' });
    expect(spec).toContain(`test("My test"`);
    expect(spec).toContain(`p.on('pageerror'`);
    expect(spec).toContain(`r.status() >= 500 && r.url().startsWith(appOrigin)`);
    expect(spec).toContain(`m.type() === 'error'`);
    expect(spec).toContain(`p.on('dialog'`);
    expect(spec).toContain(`page.context().on('page', watch)`);
    expect(spec).toContain(`expect(problems`);
    expect(spec).toContain(`description: "0/1"`);
    expect(spec).not.toMatch(/waitForTimeout|setTimeout/);
  });

  it('waits for the recorded API call and for the loader to go, never a fixed sleep', () => {
    const spec = buildPlaywrightSpec(
      session,
      [act({ waits: { responses: [{ method: 'POST', path: '/api/save' }], loadersHidden: ['[data-testid="spinner"]'] } })],
      [],
      { regression: true }
    );
    expect(spec).toContain(`page.waitForResponse(`);
    expect(spec).toContain(`r.request().method() === "POST" && new URL(r.url()).pathname === "/api/save"`);
    expect(spec).toContain(`page.getByTestId("load").click(),`);
    expect(spec).toContain(`await expect(page.getByTestId("spinner")).toBeHidden();`);
    expect(spec).not.toMatch(/waitForTimeout/);
  });

  it('drops wait hints that are not a plain path or method, so recorded data cannot inject code', () => {
    const spec = buildPlaywrightSpec(
      session,
      [act({ waits: { responses: [{ method: 'POST', path: '/api?token=abc' }, { method: 'x"; evil()', path: '/ok' }, { method: 'GET', path: '"+process.exit()+"' }] } })],
      [],
      { regression: true }
    );
    expect(spec).not.toContain('waitForResponse');
    expect(spec).not.toContain('evil');
    expect(spec).not.toContain('token=abc');
  });

  it('keeps masked failure evidence for every attempt, and none when the test passes', () => {
    const spec = buildPlaywrightSpec(session, [act({})], [], { regression: true });
    expect(spec).toContain('test.afterEach(');
    expect(spec).toContain('if (testInfo.status === testInfo.expectedStatus) return;');
    expect(spec).toContain(`mask: maskTargets(p)`);
    expect(spec).toContain(`input[type="password"], input[type="email"], input[type="tel"], input[autocomplete="one-time-code"]`);
    expect(spec).toContain(`type: 'jpeg', quality: 70, fullPage: true`);
    expect(spec).toContain(`testInfo.attach('context'`);
    expect(spec).toContain('skipped: the page has a password field');
    expect(spec).toContain(`u.origin + u.pathname`);
    // Plain exports do not carry any of it.
    expect(buildPlaywrightSpec(session, [act({})], [])).not.toContain('afterEach');
  });

  it('also masks recorded sensitive inputs, by their own locator', () => {
    const spec = buildPlaywrightSpec(session, [act({ kind: 'input', label: 'Enter value in "Card PIN"', selector: '[data-testid="pin"]', inputValue: '1' })], [], { regression: true });
    expect(spec).toContain('p.getByTestId("pin")');
  });

  it('checks the URL after an explicit navigation', () => {
    const spec = buildPlaywrightSpec(
      session,
      [act({ kind: 'navigation', label: 'Open /next', result: 'Route changed → /next?x=1', timestamp: 99999 })],
      [],
      { regression: true }
    );
    expect(spec).toContain(`url.pathname + url.search === "/next?x=1"`);
  });
});

describe('coverage', () => {
  it('counts a step as asserted when a checkpoint follows it', () => {
    expect(computeCoverage([{ kind: 'click' }, { kind: 'checkpoint' }, { kind: 'checkpoint' }, { kind: 'input' }, { kind: 'click' }]))
      .toEqual({ steps: 3, asserted: 1 });
    expect(computeCoverage([{ kind: 'checkpoint' }, { kind: 'click' }])).toEqual({ steps: 1, asserted: 0 });
    expect(computeCoverage([])).toEqual({ steps: 0, asserted: 0 });
  });
  it('flags a test case with almost no assertions', () => {
    expect(lowCoverage({ steps: 8, asserted: 1 })).toBe(true);
    expect(lowCoverage({ steps: 4, asserted: 2 })).toBe(false);
    expect(lowCoverage({ steps: 0, asserted: 0 })).toBe(false);
  });
});

describe('testCaseCoverage', () => {
  it('counts kept steps that carry a usable automated check', () => {
    const step = (o: object) => ({ id: 's', step: 1, action: 'a', expected: 'e', assertion: null, assertValue: '', target: '', observed: '', validation: 'observed', included: true, edited: false, ...o });
    const tc = { steps: [step({ assertion: 'visible' }), step({ assertion: 'text_contains', assertValue: '' }), step({ assertion: 'text_contains', assertValue: 'Done' }), step({}), step({ assertion: 'visible', included: false })] } as never;
    expect(testCaseCoverage(tc)).toEqual({ steps: 4, asserted: 2 });
  });
});

describe('buildRegressionSpec', () => {
  const base = generateTestCase(session, [act({ outcome: { appeared: [{ role: 'alert', text: 'Done', selector: '#done' }], disappeared: [] } })], []);
  const tc: TestCase = { ...base, status: 'approved', reviewer: 'Rita', decidedAt: 1, recording: snapshotRecording(session, [act({ outcome: { appeared: [{ role: 'alert', text: 'Done', selector: '#done' }], disappeared: [] } })], [cp]) };

  it('uses the stored recording, the reviewed assertion and the test case title', () => {
    const built = buildRegressionSpec(tc)!;
    expect(built.spec).toContain(`test(${JSON.stringify(tc.title)}`);
    expect(built.spec).toContain('toContainText("Done")');
    expect(built.coverage).toEqual({ steps: 1, asserted: 1 });
  });

  it('refuses a test case without a stored recording', () => {
    expect(buildRegressionSpec({ ...tc, recording: undefined })).toBeNull();
  });
});
