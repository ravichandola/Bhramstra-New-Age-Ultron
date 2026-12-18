import { PDF_LIMITS, type PdfFacts } from './types';

/** The part of pdf.js this needs, so the panel, the companion and tests can each bring their own copy. */
export interface PdfJs {
  getDocument(options: Record<string, unknown>): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{ getTextContent(): Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }>; cleanup?(): void }>;
      destroy?(): Promise<void> | void;
    }>;
    destroy?(): Promise<void> | void;
  };
}

const mb = (bytes: number) => `${Math.ceil(bytes / (1024 * 1024))} MB`;
const startsWith = (bytes: Uint8Array) => {
  const head = Array.from(bytes.subarray(0, 40), (b) => (b > 32 && b < 127 ? String.fromCharCode(b) : ' ')).join('').trim().split(' ')[0] ?? '';
  return head ? `starts with ${head.slice(0, 10)}` : 'has no readable start';
};

/** What is wrong when `bytes` is not a PDF, or is too big to read; null when it can be read. */
export function pdfProblem(bytes: Uint8Array): string | null {
  if (bytes.byteLength > PDF_LIMITS.bytes) return `The PDF is ${mb(bytes.byteLength)}; the limit is ${mb(PDF_LIMITS.bytes)}.`;
  // The header may follow a few bytes of junk, which readers accept.
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  if (!head.includes('%PDF-')) return `The file is not a PDF (${startsWith(bytes)})`;
  return null;
}

/**
 * Reads the text, page count and size of a PDF. Parsing is bounded (size, pages, characters) and never evaluates
 * code from the file. The text is normalised (NFKC, whitespace collapsed) and is never stored by callers.
 */
export async function extractPdfFacts(bytes: Uint8Array, pdfjs: PdfJs, fileName = ''): Promise<PdfFacts> {
  const problem = pdfProblem(bytes);
  if (problem) throw new Error(problem);
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    const e = error as { name?: string; message?: string };
    if (e?.name === 'PasswordException') throw new Error('The PDF is password protected.');
    throw new Error(`The PDF could not be read: ${e?.message ?? 'unknown error'}`);
  }
  try {
    if (doc.numPages > PDF_LIMITS.pages) throw new Error(`The PDF has ${doc.numPages} pages; the limit is ${PDF_LIMITS.pages}.`);
    let text = '';
    const pageStarts: number[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pageStarts.push(text.length + (text ? 1 : 0));
      // Pieces are joined by a space where the page breaks a line, and by nothing otherwise; whitespace is then collapsed.
      const pageText = content.items.map((i) => (i.str ?? '') + (i.hasEOL ? ' ' : '')).join('');
      text = `${text}${text ? ' ' : ''}${pageText}`.normalize('NFKC').replace(/\s+/g, ' ');
      page.cleanup?.();
      if (text.length > PDF_LIMITS.characters) throw new Error(`The PDF has more than ${PDF_LIMITS.characters.toLocaleString('en-US')} characters of text; the limit is ${PDF_LIMITS.characters.toLocaleString('en-US')}.`);
    }
    return { fileName, pageCount: doc.numPages, text: text.trim(), byteLength: bytes.byteLength, pageStarts };
  } finally {
    await doc.destroy?.();
  }
}
