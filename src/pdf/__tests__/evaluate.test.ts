import { describe, expect, it } from 'vitest';
import { evaluatePdfCheck } from '../evaluate';
import type { PdfFacts, PdfSpec } from '../types';

const facts: PdfFacts = { fileName: 'invoice-2024.pdf', pageCount: 3, text: 'Invoice INV-0042 Total due $15.00 Thank you', byteLength: 10, pageStarts: [0, 17, 32] };
const run = (check: PdfSpec['check'], f: PdfFacts = facts) => evaluatePdfCheck(f, { version: 1, from: 'download', check });

describe('evaluatePdfCheck text', () => {
  it('finds text and says which page', () => {
    expect(run({ type: 'text', op: 'contains', value: 'Total due' })).toEqual({ status: 'pass', message: 'found on page 2' });
    expect(run({ type: 'text', op: 'contains', value: 'Thank' }).message).toBe('found on page 3');
  });
  it('normalises the expected value like the text', () => {
    expect(run({ type: 'text', op: 'contains', value: '  Total\n  due ' }).status).toBe('pass');
    expect(run({ type: 'text', op: 'contains', value: 'ﬁne' }, { ...facts, text: 'fine' }).status).toBe('pass');
  });
  it('is case sensitive unless told otherwise', () => {
    expect(run({ type: 'text', op: 'contains', value: 'total due' }).status).toBe('fail');
    expect(run({ type: 'text', op: 'contains', value: 'total due', ignoreCase: true }).status).toBe('pass');
  });
  it('states facts, never the text, when it is not found', () => {
    const r = run({ type: 'text', op: 'contains', value: 'Refund' });
    expect(r).toEqual({ status: 'fail', message: 'not found in invoice-2024.pdf (3 pages, 43 characters)' });
    expect(r.message).not.toContain('Invoice INV');
  });
  it('checks absence', () => {
    expect(run({ type: 'text', op: 'notContains', value: 'DRAFT' }).status).toBe('pass');
    const r = run({ type: 'text', op: 'notContains', value: 'Total' });
    expect(r.status).toBe('fail');
    expect(r.message).toContain('page 2');
  });
  it('matches patterns, with and without case', () => {
    expect(run({ type: 'text', op: 'matches', value: 'INV-\\d{4}' }).status).toBe('pass');
    expect(run({ type: 'text', op: 'matches', value: 'inv-\\d{4}' }).status).toBe('fail');
    expect(run({ type: 'text', op: 'matches', value: 'inv-\\d{4}', ignoreCase: true }).status).toBe('pass');
  });
  it('refuses a risky or invalid pattern instead of running it', () => {
    expect(run({ type: 'text', op: 'matches', value: '(a+)+$' })).toMatchObject({ status: 'fail', message: expect.stringContaining('repeated group') });
    expect(run({ type: 'text', op: 'matches', value: '(' })).toMatchObject({ status: 'fail', message: expect.stringContaining('not a valid') });
  });
  it('says so when there is no text', () => {
    expect(run({ type: 'text', op: 'contains', value: 'x' }, { ...facts, text: '' })).toEqual({ status: 'fail', message: 'No text found (a scanned image?)' });
  });
  it('omits the page when page positions are unknown', () => {
    expect(run({ type: 'text', op: 'contains', value: 'Total' }, { ...facts, pageStarts: undefined }).message).toBe('found');
  });
});

describe('evaluatePdfCheck page count and file name', () => {
  it('compares the page count', () => {
    expect(run({ type: 'pageCount', op: 'equals', value: 3 }).status).toBe('pass');
    expect(run({ type: 'pageCount', op: 'equals', value: 2 })).toEqual({ status: 'fail', message: 'invoice-2024.pdf has 3 pages, expected 2' });
    expect(run({ type: 'pageCount', op: 'atLeast', value: 3 }).status).toBe('pass');
    expect(run({ type: 'pageCount', op: 'atLeast', value: 4 }).message).toContain('at least 4');
    expect(run({ type: 'pageCount', op: 'atMost', value: 3 }).status).toBe('pass');
    expect(run({ type: 'pageCount', op: 'atMost', value: 2 }).status).toBe('fail');
  });
  it('compares the file name', () => {
    expect(run({ type: 'fileName', op: 'equals', value: 'invoice-2024.pdf' }).status).toBe('pass');
    expect(run({ type: 'fileName', op: 'equals', value: 'other.pdf' }).message).toContain('is not');
    expect(run({ type: 'fileName', op: 'matches', value: '^invoice-\\d+\\.pdf$' }).status).toBe('pass');
    expect(run({ type: 'fileName', op: 'matches', value: '^report' }).message).toContain('does not match');
    expect(run({ type: 'fileName', op: 'matches', value: '(' }).status).toBe('fail');
  });
});

describe('evaluatePdfCheck source', () => {
  it('is one self-contained function that rebuilds from its text and agrees', () => {
    const source = evaluatePdfCheck.toString();
    expect(source.startsWith('function evaluatePdfCheck')).toBe(true);
    expect(source).not.toMatch(/\bimport\b|\brequire\s*\(|__name|__vite|__vi_import|\bexports\./);
    const rebuilt = new Function(`return (${source})`)() as typeof evaluatePdfCheck;
    const spec: PdfSpec = { version: 1, from: 'opened', check: { type: 'text', op: 'contains', value: 'Total due' } };
    expect(rebuilt(facts, spec)).toEqual(evaluatePdfCheck(facts, spec));
  });
});
