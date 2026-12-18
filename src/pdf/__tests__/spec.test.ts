import { describe, expect, it } from 'vitest';
import { describePdfCheck } from '../describe';
import type { PdfSpec } from '../types';
import { validatePdfSpec } from '../validate';

const spec = (check: PdfSpec['check'], over: Partial<PdfSpec> = {}): PdfSpec => ({ version: 1, from: 'download', check, ...over });

describe('validatePdfSpec', () => {
  it.each<[string, PdfSpec]>([
    ['contains', spec({ type: 'text', op: 'contains', value: 'Invoice 42' })],
    ['notContains', spec({ type: 'text', op: 'notContains', value: 'DRAFT' })],
    ['matches', spec({ type: 'text', op: 'matches', value: 'INV-\\d{4}', ignoreCase: true })],
    ['equals pages', spec({ type: 'pageCount', op: 'equals', value: 2 })],
    ['at least', spec({ type: 'pageCount', op: 'atLeast', value: 0 })],
    ['file name', spec({ type: 'fileName', op: 'equals', value: 'invoice.pdf' })],
    ['file name pattern', spec({ type: 'fileName', op: 'matches', value: '^invoice-\\d+\\.pdf$' }, { from: 'opened', name: 'invoice' })],
  ])('accepts %s', (_n, s) => expect(validatePdfSpec(s)).toEqual([]));

  it.each<[string, unknown]>([
    ['not an object', null],
    ['an array', []],
    ['a newer version', { ...spec({ type: 'pageCount', op: 'equals', value: 1 }), version: 2 }],
    ['an unknown source', { ...spec({ type: 'pageCount', op: 'equals', value: 1 }), from: 'email' }],
    ['an unknown type', spec({ type: 'ocr' } as never)],
    ['an unknown text op', spec({ type: 'text', op: 'startsWith', value: 'x' } as never)],
    ['empty text', spec({ type: 'text', op: 'contains', value: '  ' })],
    ['long text', spec({ type: 'text', op: 'contains', value: 'x'.repeat(2001) })],
    ['a negative page count', spec({ type: 'pageCount', op: 'equals', value: -1 })],
    ['a fractional page count', spec({ type: 'pageCount', op: 'atMost', value: 1.5 })],
    ['a bad count op', spec({ type: 'pageCount', op: 'less', value: 1 } as never)],
    ['a bad pattern', spec({ type: 'text', op: 'matches', value: '(' })],
    ['a risky pattern', spec({ type: 'text', op: 'matches', value: '(a+)+$' })],
    ['a risky name', spec({ type: 'pageCount', op: 'equals', value: 1 }, { name: '(a+)+' })],
    ['an empty file name', spec({ type: 'fileName', op: 'equals', value: '' })],
    ['a bad file name op', spec({ type: 'fileName', op: 'contains', value: 'x' } as never)],
  ])('refuses %s', (_n, s) => expect(validatePdfSpec(s).length).toBeGreaterThan(0));

  it('refuses a payload over 4,000 characters', () => {
    const big = spec({ type: 'text', op: 'matches', value: 'a'.repeat(190) }, { name: 'b'.repeat(190) });
    expect(validatePdfSpec(big)).toEqual([]);
    const huge = { ...big, extra: 'x'.repeat(4000) };
    expect(validatePdfSpec(huge)).toContain('The PDF check is too large.');
  });

  it('handles values that cannot be serialised', () => {
    const cyclic: Record<string, unknown> = { ...spec({ type: 'pageCount', op: 'equals', value: 1 }) };
    cyclic.self = cyclic;
    expect(validatePdfSpec(cyclic)).toContain('The PDF check cannot be read.');
  });
});

describe('describePdfCheck', () => {
  it('says each check in plain words', () => {
    expect(describePdfCheck(spec({ type: 'text', op: 'contains', value: 'Total' }))).toBe('PDF text contains "Total"');
    expect(describePdfCheck(spec({ type: 'text', op: 'notContains', value: 'DRAFT' }))).toBe('PDF text does not contain "DRAFT"');
    expect(describePdfCheck(spec({ type: 'text', op: 'matches', value: 'INV-\\d+' }))).toBe('PDF text matches INV-\\d+');
    expect(describePdfCheck(spec({ type: 'pageCount', op: 'equals', value: 1 }))).toBe('PDF has 1 page');
    expect(describePdfCheck(spec({ type: 'pageCount', op: 'atLeast', value: 3 }))).toBe('PDF has at least 3 pages');
    expect(describePdfCheck(spec({ type: 'pageCount', op: 'atMost', value: 3 }))).toBe('PDF has at most 3 pages');
    expect(describePdfCheck(spec({ type: 'fileName', op: 'equals', value: 'a.pdf' }))).toBe('PDF file name is "a.pdf"');
    expect(describePdfCheck(spec({ type: 'fileName', op: 'matches', value: '^a' }, { name: 'inv' }))).toBe('PDF file name matches ^a (in the PDF named like "inv")');
  });
});
