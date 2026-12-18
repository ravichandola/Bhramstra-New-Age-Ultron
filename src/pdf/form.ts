import type { PdfSpec } from './types';

export type PdfCheckType = PdfSpec['check']['type'];

export const PDF_TYPE_OPTIONS: { value: PdfCheckType; label: string }[] = [
  { value: 'text', label: 'Text in the PDF' },
  { value: 'pageCount', label: 'Number of pages' },
  { value: 'fileName', label: 'File name' },
];
export const PDF_TEXT_OPTIONS = [
  { value: 'contains', label: 'Contains' },
  { value: 'notContains', label: 'Does not contain' },
  { value: 'matches', label: 'Matches a pattern' },
] as const;
export const PDF_COUNT_OPTIONS = [
  { value: 'equals', label: 'Is exactly' },
  { value: 'atLeast', label: 'Is at least' },
  { value: 'atMost', label: 'Is at most' },
] as const;
export const PDF_NAME_OPTIONS = [
  { value: 'equals', label: 'Is' },
  { value: 'matches', label: 'Matches a pattern' },
] as const;

/** A new check of a type, with values that are valid except for the text the tester still has to type. */
export function blankPdfCheck(type: PdfCheckType): PdfSpec['check'] {
  if (type === 'pageCount') return { type, op: 'atLeast', value: 1 };
  if (type === 'fileName') return { type, op: 'matches', value: '\\.pdf$' };
  return { type: 'text', op: 'contains', value: '' };
}

export function blankPdfSpec(from: PdfSpec['from'] = 'opened'): PdfSpec {
  return { version: 1, from, check: blankPdfCheck('text') };
}

/** Switching the type keeps the source and the file-name pattern, and starts the check afresh. */
export function withPdfType(spec: PdfSpec, type: PdfCheckType): PdfSpec {
  return spec.check.type === type ? spec : { ...spec, check: blankPdfCheck(type) };
}
