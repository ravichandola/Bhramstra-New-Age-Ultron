// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { extractPdfFacts, type PdfJs } from '../extract';
import { PDF_LIMITS } from '../types';
import { buildPdf } from './fixtures';

async function realPdfJs(): Promise<PdfJs> {
  return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJs;
}

describe('extractPdfFacts with the real pdf.js', () => {
  it('reads the text and page count of a two page PDF', async () => {
    const facts = await extractPdfFacts(buildPdf([['Invoice INV-0042', 'Total  due: $15.00'], ['Thank you']]), await realPdfJs(), 'invoice.pdf');
    expect(facts.pageCount).toBe(2);
    expect(facts.fileName).toBe('invoice.pdf');
    expect(facts.text).toContain('Invoice INV-0042');
    expect(facts.text).toContain('Total due: $15.00');
    expect(facts.text).toContain('Thank you');
    expect(facts.text).not.toMatch(/\s{2}/);
    expect(facts.pageStarts).toHaveLength(2);
    expect(facts.text.indexOf('Thank you')).toBeGreaterThanOrEqual(facts.pageStarts![1]! - 1);
  });

  it('reads a Node Buffer, which readFile returns and pdf.js refuses as it is', async () => {
    const facts = await extractPdfFacts(Buffer.from(buildPdf([['From a file']])), await realPdfJs(), 'f.pdf');
    expect(facts.text).toContain('From a file');
  });

  it('reports a page with no text as empty text', async () => {
    const facts = await extractPdfFacts(buildPdf([[]]), await realPdfJs());
    expect(facts).toMatchObject({ pageCount: 1, text: '' });
  });

  it('refuses an HTML page, as an expired session returns', async () => {
    const html = new TextEncoder().encode('<!DOCTYPE html><html><body>Sign in</body></html>');
    await expect(extractPdfFacts(html, await realPdfJs())).rejects.toThrow('The file is not a PDF (starts with <!DOCTYPE)');
  });

  it('reports a damaged PDF in words', async () => {
    const broken = new TextEncoder().encode('%PDF-1.4\nthis is not a document');
    await expect(extractPdfFacts(broken, await realPdfJs())).rejects.toThrow(/could not be read/);
  });
});

describe('extractPdfFacts limits and errors', () => {
  const pdfHeader = new TextEncoder().encode('%PDF-1.7\n');
  const fake = (doc: object | Error): PdfJs => ({ getDocument: () => ({ promise: doc instanceof Error ? Promise.reject(doc) : Promise.resolve(doc as never) }) });

  it('refuses a file over 25 MB before parsing it', async () => {
    const big = new Uint8Array(PDF_LIMITS.bytes + 1);
    big.set(pdfHeader);
    await expect(extractPdfFacts(big, fake(new Error('never')))).rejects.toThrow('the limit is 25 MB');
  });

  it('says a password protected PDF is protected', async () => {
    const err = Object.assign(new Error('No password given'), { name: 'PasswordException' });
    await expect(extractPdfFacts(pdfHeader, fake(err))).rejects.toThrow('The PDF is password protected.');
  });

  it('refuses more than 500 pages and destroys the document', async () => {
    let destroyed = false;
    const doc = { numPages: 501, getPage: async () => { throw new Error('unused'); }, destroy: async () => { destroyed = true; } };
    await expect(extractPdfFacts(pdfHeader, fake(doc))).rejects.toThrow('501 pages; the limit is 500');
    expect(destroyed).toBe(true);
  });

  it('refuses more than a million characters', async () => {
    const page = { getTextContent: async () => ({ items: [{ str: 'a'.repeat(600_000) }] }) };
    const doc = { numPages: 2, getPage: async () => page };
    await expect(extractPdfFacts(pdfHeader, fake(doc))).rejects.toThrow('more than 1,000,000 characters');
  });

  it('passes isEvalSupported: false to pdf.js and normalises text', async () => {
    let options: Record<string, unknown> = {};
    const page = { getTextContent: async () => ({ items: [{ str: 'ﬁne', hasEOL: true }, { str: 'print' }] }) };
    const pdfjs: PdfJs = { getDocument: (o) => { options = o; return { promise: Promise.resolve({ numPages: 1, getPage: async () => page }) }; } };
    const facts = await extractPdfFacts(pdfHeader, pdfjs, 'x.pdf');
    expect(options.isEvalSupported).toBe(false);
    expect(facts.text).toBe('fine print');
  });

  it('describes a file with no readable start', async () => {
    await expect(extractPdfFacts(new Uint8Array([0, 1, 2]), fake(new Error('never')))).rejects.toThrow('The file is not a PDF (has no readable start)');
  });

  it('is one self-contained function that rebuilds from its text', async () => {
    const source = extractPdfFacts.toString();
    expect(source).toMatch(/^(async )?function extractPdfFacts/);
    expect(source).not.toMatch(/\bimport\b|\brequire\s*\(|__name|__vite|__vi_import|\bexports\.|PDF_LIMITS/);
    const rebuilt = new Function(`return (${source})`)() as typeof extractPdfFacts;
    const facts = await rebuilt(buildPdf([['Hello world']]), await realPdfJs(), 'a.pdf');
    expect(facts).toMatchObject({ pageCount: 1, fileName: 'a.pdf' });
    expect(facts.text).toContain('Hello world');
  });
});
