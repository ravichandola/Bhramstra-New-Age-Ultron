// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { checkPdfNow, nameOfPdf } from '../read';
import type { PdfSpec } from '../types';
import { buildPdf } from './fixtures';

const spec = (check: PdfSpec['check'], over: Partial<PdfSpec> = {}): PdfSpec => ({ version: 1, from: 'opened', check, ...over });
const pdfjs = () => import('pdfjs-dist/legacy/build/pdf.mjs') as never;
const bytes = buildPdf([['Invoice INV-7', 'Total due $9']]);
const file = (data: Uint8Array, name = 'invoice.pdf') => Object.assign(new Blob([data as BlobPart]), { name });
const response = (data: Uint8Array | string, init: ResponseInit & { url?: string } = {}) => {
  const res = new Response(data as BodyInit, init);
  if (init.url) Object.defineProperty(res, 'url', { value: init.url });
  return res;
};

describe('checkPdfNow', () => {
  it('reads a chosen file and passes', async () => {
    const r = await checkPdfNow(spec({ type: 'text', op: 'contains', value: 'Total due' }), { file: file(bytes) }, { pdfjs });
    expect(r).toEqual({ status: 'pass', message: 'found on page 1' });
  });

  it('fails with facts only when the text is missing', async () => {
    const r = await checkPdfNow(spec({ type: 'text', op: 'contains', value: 'Refund' }), { file: file(bytes) }, { pdfjs });
    expect(r.status).toBe('fail');
    expect(r.message).toBe('not found in invoice.pdf (1 page, 26 characters)');
  });

  it('checks the page count and the file name of a chosen file', async () => {
    expect((await checkPdfNow(spec({ type: 'pageCount', op: 'equals', value: 1 }), { file: file(bytes) }, { pdfjs })).status).toBe('pass');
    expect((await checkPdfNow(spec({ type: 'fileName', op: 'matches', value: '^invoice' }), { file: file(bytes) }, { pdfjs })).status).toBe('pass');
  });

  it('fetches the tab address with cookies and takes the name from the response', async () => {
    const fetchFn = vi.fn().mockResolvedValue(response(bytes, { headers: { 'content-disposition': 'attachment; filename="march.pdf"' }, url: 'https://x.test/get?id=1' }));
    const r = await checkPdfNow(spec({ type: 'fileName', op: 'equals', value: 'march.pdf' }), { tabUrl: 'https://x.test/get?id=1' }, { fetch: fetchFn, pdfjs });
    expect(r.status).toBe('pass');
    expect(fetchFn).toHaveBeenCalledWith('https://x.test/get?id=1', { credentials: 'include' });
  });

  it('says it is not a PDF when the address returns a sign-in page', async () => {
    const fetchFn = vi.fn().mockResolvedValue(response('<!DOCTYPE html><title>Sign in</title>'));
    const r = await checkPdfNow(spec({ type: 'pageCount', op: 'atLeast', value: 1 }), { tabUrl: 'https://x.test/a' }, { fetch: fetchFn, pdfjs });
    expect(r).toEqual({ status: 'fail', message: 'The file is not a PDF (starts with <!DOCTYPE)' });
  });

  it('asks for the file when the tab address cannot be fetched', async () => {
    const q = spec({ type: 'pageCount', op: 'atLeast', value: 1 });
    expect((await checkPdfNow(q, { tabUrl: 'blob:https://x.test/1' }, { pdfjs })).message).toContain('Choose the downloaded file');
    expect((await checkPdfNow(q, {}, { pdfjs })).message).toContain('Choose the downloaded file');
    const down = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    expect((await checkPdfNow(q, { tabUrl: 'https://x.test/a' }, { fetch: down, pdfjs })).message).toContain('Choose the downloaded file');
    const denied = vi.fn().mockResolvedValue(response('no', { status: 403 }));
    expect((await checkPdfNow(q, { tabUrl: 'https://x.test/a' }, { fetch: denied, pdfjs })).message).toContain('answered 403');
  });

  it('applies the name pattern before reading', async () => {
    const q = spec({ type: 'pageCount', op: 'atLeast', value: 1 }, { name: 'receipt' });
    const loader = vi.fn(pdfjs);
    const r = await checkPdfNow(q, { file: file(bytes) }, { pdfjs: loader });
    expect(r.message).toBe('The PDF "invoice.pdf" does not have a name like receipt');
    expect(loader).not.toHaveBeenCalled();
  });

  it('refuses an invalid spec without reading anything', async () => {
    const r = await checkPdfNow(spec({ type: 'text', op: 'contains', value: '' }), { file: file(bytes) }, { pdfjs });
    expect(r.status).toBe('fail');
  });

  it('turns a reader error into a failed check', async () => {
    const r = await checkPdfNow(spec({ type: 'pageCount', op: 'atLeast', value: 1 }), { file: file(bytes) }, { pdfjs: () => Promise.reject(new Error('boom')) });
    expect(r).toEqual({ status: 'fail', message: 'boom' });
  });
});

describe('nameOfPdf', () => {
  it('prefers the disposition, then the last path segment, and decodes it', () => {
    expect(nameOfPdf('https://x.test/a/b.pdf', 'attachment; filename="c.pdf"')).toBe('c.pdf');
    expect(nameOfPdf('https://x.test/a/my%20file.pdf?x=1')).toBe('my file.pdf');
    expect(nameOfPdf('not a url')).toBe('');
    expect(nameOfPdf('https://x.test/%E0%A4%A')).toBe('%E0%A4%A');
  });
});
