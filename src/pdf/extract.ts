import type { PdfFacts } from './types';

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

/**
 * Reads the text, page count and size of a PDF. Parsing is bounded (25 MB, 500 pages, 1,000,000 characters) and never
 * evaluates code from the file. The text is normalised (NFKC, whitespace collapsed) and is never stored by callers.
 * Self-contained (no import, no outside name, limits written inline), so its source is written into generated specs
 * and the panel, the companion and an exported spec read a PDF the same way.
 */
export async function extractPdfFacts(bytes: Uint8Array, pdfjs: PdfJs, fileName = ''): Promise<PdfFacts> {
  const maxBytes = 25 * 1024 * 1024;
  const maxPages = 500;
  const maxCharacters = 1_000_000;
  const mb = (n: number) => `${Math.ceil(n / (1024 * 1024))} MB`;
  if (bytes.byteLength > maxBytes) throw new Error(`The PDF is ${mb(bytes.byteLength)}; the limit is ${mb(maxBytes)}.`);
  // The header may follow a few bytes of junk, which readers accept.
  let head = '';
  for (const b of bytes.subarray(0, 1024)) head += String.fromCharCode(b);
  if (!head.includes('%PDF-')) {
    let start = '';
    for (const b of bytes.subarray(0, 40)) start += b > 32 && b < 127 ? String.fromCharCode(b) : ' ';
    const word = start.trim().split(' ')[0] ?? '';
    throw new Error(`The file is not a PDF (${word ? `starts with ${word}` : 'has no readable start'})`);
  }
  // A plain Uint8Array copy: pdf.js refuses a Node Buffer (what readFile returns), and takes over the array it is given.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    const e = error as { name?: string; message?: string };
    if (e?.name === 'PasswordException') throw new Error('The PDF is password protected.');
    throw new Error(`The PDF could not be read: ${e?.message ?? 'unknown error'}`);
  }
  try {
    if (doc.numPages > maxPages) throw new Error(`The PDF has ${doc.numPages} pages; the limit is ${maxPages}.`);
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
      if (text.length > maxCharacters) throw new Error(`The PDF has more than ${maxCharacters.toLocaleString('en-US')} characters of text; the limit is ${maxCharacters.toLocaleString('en-US')}.`);
    }
    return { fileName, pageCount: doc.numPages, text: text.trim(), byteLength: bytes.byteLength, pageStarts };
  } finally {
    await doc.destroy?.();
  }
}
