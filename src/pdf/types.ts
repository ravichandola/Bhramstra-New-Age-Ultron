/**
 * PDF checks: what the tester asked about a PDF the flow downloaded or opened, kept as data. DOM-free, so the
 * panel, the console, the companion and the generated specs can all use it (docs/plans/2026-12-18-pdf-checks.md).
 * The spec never holds the PDF's text, only what to look for.
 */

export type PdfTextCheck = { type: 'text'; op: 'contains' | 'notContains' | 'matches'; value: string; ignoreCase?: boolean };
export type PdfPageCountCheck = { type: 'pageCount'; op: 'equals' | 'atLeast' | 'atMost'; value: number };
export type PdfFileNameCheck = { type: 'fileName'; op: 'equals' | 'matches'; value: string };

export interface PdfSpec {
  version: 1;
  /** `download`: a file the browser saved. `opened`: a PDF shown in a tab. Both are found the same way in a run. */
  from: 'download' | 'opened';
  /** A file-name pattern (a regular expression) that picks among several PDFs in one run. */
  name?: string;
  check: PdfTextCheck | PdfPageCountCheck | PdfFileNameCheck;
}

/** What is known about a PDF once it is read. The text is normalised and never stored. */
export interface PdfFacts {
  fileName: string;
  pageCount: number;
  text: string;
  byteLength: number;
  /** Characters of text per page, in page order (page 1 first). Lets a message say where text was found. */
  pageStarts?: number[];
}

export interface PdfResult {
  status: 'pass' | 'fail';
  message: string;
}

export const PDF_CHECK_TYPES = ['text', 'pageCount', 'fileName'] as const;
export const PDF_TEXT_OPS = ['contains', 'notContains', 'matches'] as const;
export const PDF_COUNT_OPS = ['equals', 'atLeast', 'atMost'] as const;
export const PDF_NAME_OPS = ['equals', 'matches'] as const;
export const PDF_VALUE_MAX = 2_000;
export const PDF_SPEC_MAX_JSON = 4_000;
export const PDF_LIMITS = { bytes: 25 * 1024 * 1024, pages: 500, characters: 1_000_000 } as const;
