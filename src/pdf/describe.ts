import type { PdfSpec } from './types';

const quote = (v: string) => `"${v}"`;

/** A plain-English line for a PDF check: labels, Markdown, search and diffs. Never used to run the check. */
export function describePdfCheck(spec: PdfSpec): string {
  const c = spec.check;
  const named = spec.name ? ` (in the PDF named like ${quote(spec.name)})` : '';
  switch (c.type) {
    case 'text':
      return `PDF text ${c.op === 'contains' ? 'contains' : c.op === 'notContains' ? 'does not contain' : 'matches'} ${c.op === 'matches' ? c.value : quote(c.value)}${named}`;
    case 'pageCount':
      return `PDF has ${c.op === 'equals' ? '' : c.op === 'atLeast' ? 'at least ' : 'at most '}${c.value} page${c.value === 1 ? '' : 's'}${named}`;
    default:
      return `PDF file name ${c.op === 'equals' ? 'is' : 'matches'} ${c.op === 'equals' ? quote(c.value) : c.value}${named}`;
  }
}
