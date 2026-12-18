import { redactTableText, type TextRedactor } from '../tables/redact';
import type { PdfSpec } from './types';

/**
 * A PDF check as it leaves the computer on team upload: the text to look for, the file name and the name pattern
 * pass the same redaction as a table check, so a personal value is replaced (the shared check then fails, by
 * design) and a plain one is kept. The page count carries no text and stays.
 */
export function redactPdfSpec(spec: PdfSpec, redact: TextRedactor = redactTableText): PdfSpec {
  const c = spec.check;
  const check: PdfSpec['check'] = c.type === 'pageCount' ? c : ({ ...c, value: redact(c.value) } as PdfSpec['check']);
  return { ...spec, ...(spec.name !== undefined ? { name: redact(spec.name) } : {}), check };
}
