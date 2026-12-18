import { describe, expect, it } from 'vitest';
import { isAutomatedCheck } from '../shared-kernel/testCases';
import { newPdfCheckStep } from './pdfChecks';

describe('newPdfCheckStep', () => {
  it('makes an incomplete PDF check at the end of the steps', () => {
    const step = newPdfCheckStep({ steps: [1, 2] });
    expect(step).toMatchObject({ step: 3, assertion: 'pdf', target: 'body', included: true, pdf: { version: 1, from: 'opened', check: { type: 'text', op: 'contains', value: '' } } });
    expect(step.id).toMatch(/^tcs-web-/);
    expect(isAutomatedCheck(step)).toBe(false);
  });

  it('keeps the spec it is given and describes it', () => {
    const pdf = { version: 1 as const, from: 'download' as const, check: { type: 'pageCount' as const, op: 'equals' as const, value: 2 } };
    const step = newPdfCheckStep({ steps: [] }, pdf);
    expect(step).toMatchObject({ assertValue: 'PDF has 2 pages', expected: 'PDF has 2 pages', pdf });
    expect(isAutomatedCheck(step)).toBe(true);
  });
});
