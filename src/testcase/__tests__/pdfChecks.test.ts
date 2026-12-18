import { describe, expect, it } from 'vitest';
import type { PdfSpec } from '../../pdf/types';
import { CHECKPOINT_KINDS, ELEMENT_CHECKPOINT_KINDS, kindNeedsValue, selectableKinds } from '../../shared/checkpointKinds';
import { isAutomatedCheck, withAssertion } from '../checks';
import { generateTestCase, submitBlocker } from '../generate';
import type { TestCase, TestCaseStep } from '../types';
import { validateTestCase } from '../validate';

const pdf: PdfSpec = { version: 1, from: 'download', check: { type: 'text', op: 'contains', value: 'Total' } };
const step = (over: Partial<TestCaseStep> = {}): TestCaseStep => ({
  id: 's1', step: 1, action: 'Check the invoice', expected: 'It says Total', assertion: 'pdf', assertValue: 'PDF text contains "Total"', pdf,
  target: 'body', observed: '', validation: 'observed', included: true, edited: false, ...over,
});
const testCase = (steps: TestCaseStep[]): TestCase => ({
  id: 'tc', sessionId: 's', title: 'Invoice', objective: '', preconditions: '', steps, status: 'draft', generatedAt: 1, authorChecked: true,
} as TestCase);

describe('the pdf kind', () => {
  it('is a kind that the generic lists leave out', () => {
    expect(CHECKPOINT_KINDS).toContain('pdf');
    expect(ELEMENT_CHECKPOINT_KINDS).not.toContain('pdf');
    expect(kindNeedsValue('pdf')).toBe(false);
  });
  it('is offered only to a step that already has it', () => {
    expect(selectableKinds('visible')).not.toContain('pdf');
    expect(selectableKinds('pdf')).toContain('pdf');
    expect(selectableKinds('pdf')).not.toContain('table');
    expect(selectableKinds('table')).not.toContain('pdf');
  });
});

describe('isAutomatedCheck and withAssertion for a PDF check', () => {
  it('needs a valid spec, whatever the summary says', () => {
    expect(isAutomatedCheck(step())).toBe(true);
    expect(isAutomatedCheck(step({ pdf: undefined }))).toBe(false);
    expect(isAutomatedCheck(step({ pdf: { ...pdf, check: { type: 'pageCount', op: 'equals', value: -1 } } }))).toBe(false);
  });
  it('drops the spec and its summary when the kind changes, and keeps both for pdf', () => {
    const next = withAssertion(step(), 'visible');
    expect(next).toMatchObject({ assertion: 'visible', assertValue: '' });
    expect('pdf' in next).toBe(false);
    expect(withAssertion(step(), 'pdf')).toMatchObject({ assertion: 'pdf', pdf, assertValue: 'PDF text contains "Total"' });
    expect(withAssertion(step({ assertion: 'visible', assertValue: 'x', pdf: undefined }), null).assertValue).toBe('x');
  });
});

describe('validateTestCase and submitBlocker', () => {
  it('blocks a PDF step with no valid spec', () => {
    const bad = validateTestCase(testCase([step({ pdf: undefined })]));
    expect(bad.issues.some((i) => i.id === 'step-assertion-pdf-s1' && i.severity === 'blocker')).toBe(true);
    expect(validateTestCase(testCase([step()])).issues.some((i) => i.id.startsWith('step-assertion-pdf'))).toBe(false);
    expect(submitBlocker(testCase([step({ pdf: undefined })]))).toMatch(/PDF check is incomplete/);
    expect(submitBlocker(testCase([step()]))).toBeNull();
  });
});

describe('generateTestCase', () => {
  it('carries the spec of a recorded PDF check and its summary', () => {
    const session = { id: 's', name: 'S', targetApp: 'x', entryRoute: '/inv', origin: 'http://x', targetLabel: 'Shop' } as never;
    const action = { id: 'a1', sessionId: 's', step: 1, kind: 'checkpoint', label: 'PDF check', selector: 'body', timestamp: 5, durationMs: 0, result: 'Passed' } as never;
    const cp = { id: 'c1', sessionId: 's', kind: 'pdf', selector: 'body', expectedValue: 'PDF text contains "Total"', actualValue: 'found on page 1', status: 'pass', createdAt: 5, pdf } as never;
    const tc = generateTestCase(session, [action], [cp]);
    const made = tc.steps.find((s) => s.assertion === 'pdf');
    expect(made).toMatchObject({ pdf, assertValue: 'PDF text contains "Total"' });
  });
});
