import http from 'node:http';
import { chromium, expect, test, type Page } from '@playwright/test';
import { transformSync } from 'esbuild';
import { evaluatePdfCheck } from '../src/pdf/evaluate';
import { extractPdfFacts, type PdfJs } from '../src/pdf/extract';
import { buildPdf } from '../src/pdf/__tests__/fixtures';
import { pdfHelperLines } from '../src/pdf/playwright';
import type { PdfSpec } from '../src/pdf/types';

/*
 * PDF checks in a real browser. A fixture server offers a PDF four ways: shown inline at an address that does not
 * end in .pdf and needs a cookie, as an attachment, as a client-side blob: download, and as an HTML "session
 * expired" page. The exported helper (`trackPdfs` and `checkPdf`, from src/pdf/playwright.ts) watches what the
 * browser already did; its verdicts must match the panel's evaluator reading the same bytes.
 */

const PDF = buildPdf([['Invoice INV-0042', 'Total due $15.00'], ['Thank you']]);

function helper(): { trackPdfs: (page: Page) => unknown[]; checkPdf: (seen: unknown[], spec: object, timeout?: number) => Promise<void> } {
  const js = transformSync(pdfHelperLines().join('\n'), { loader: 'ts', format: 'esm', target: 'es2022' }).code;
  // Dynamic import() inside new Function resolves from this module, which can see pdfjs-dist.
  return new Function('readFile', `${js}\nreturn { trackPdfs, checkPdf };`)(undefined);
}

async function verdictOfPanel(spec: PdfSpec, name: string): Promise<'pass' | 'fail'> {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJs;
  return evaluatePdfCheck(await extractPdfFacts(PDF, pdfjs, name), spec).status;
}

const spec = (value: string, over: Partial<PdfSpec> = {}): PdfSpec => ({ version: 1, from: 'opened', check: { type: 'text', op: 'contains', value }, ...over });

test.setTimeout(120_000);

test('PDF checks: the exported helper reads inline, attached and blob PDFs, and the panel evaluator agrees', async () => {
  const server = http.createServer((req, res) => {
    const url = req.url ?? '';
    if (url === '/') {
      res.setHeader('content-type', 'text/html');
      res.end(`<!doctype html><a id="attach" href="/export?id=7">Download</a>
        <button id="blob">Blob</button>
        <script>document.getElementById('blob').onclick = async () => {
          const bytes = new Uint8Array(await (await fetch('/raw')).arrayBuffer());
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
          a.download = 'blob-invoice.pdf';
          a.click();
        };</script>`);
    } else if (url.startsWith('/view')) {
      // Behind a cookie, at an address that does not end in .pdf.
      if (!(req.headers.cookie ?? '').includes('sid=1')) {
        res.setHeader('content-type', 'text/html');
        res.end('<!doctype html><title>Session expired</title>Sign in');
      } else {
        res.setHeader('content-type', 'application/pdf');
        res.end(Buffer.from(PDF));
      }
    } else if (url.startsWith('/export')) {
      res.setHeader('content-type', 'application/pdf');
      res.setHeader('content-disposition', 'attachment; filename="march-invoice.pdf"');
      res.end(Buffer.from(PDF));
    } else if (url === '/raw') {
      res.setHeader('content-type', 'application/pdf');
      res.end(Buffer.from(PDF));
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const { trackPdfs, checkPdf } = helper();
    const context = await browser.newContext({ acceptDownloads: true });
    await context.addCookies([{ name: 'sid', value: '1', url: base }]);
    const page = await context.newPage();
    await page.goto(base);
    const seen = trackPdfs(page);

    // An attachment, from a link.
    await page.click('#attach');
    const download = spec('Total due', { from: 'download', name: 'march' });
    await checkPdf(seen, download, 15_000);
    expect(await verdictOfPanel(download, 'march-invoice.pdf')).toBe('pass');

    // A blob: download made by the page: nothing to fetch a second time.
    await page.click('#blob');
    await checkPdf(seen, spec('Thank you', { from: 'download', name: 'blob' }), 15_000);

    // A PDF opened in the tab at an address that is not a .pdf and needs the cookie. A headless browser downloads it.
    await page.goto(`${base}/view?doc=1`).catch(() => {});
    await checkPdf(seen, { version: 1, from: 'opened', check: { type: 'pageCount', op: 'equals', value: 2 } }, 15_000);

    // A wrong expectation fails with facts only, in the same words as the panel.
    const wrong = spec('Refund');
    await expect(checkPdf(seen, wrong, 1_500)).rejects.toThrow(/PDF check failed: not found in .*\(2 pages, \d+ characters\)/);
    expect(await verdictOfPanel(wrong, 'x.pdf')).toBe('fail');
    await expect(checkPdf(seen, spec('Total due', { name: 'no-such-file' }), 1_500)).rejects.toThrow(/No PDF was opened or downloaded with a name like no-such-file/);

    // The session expired: the server answers with a page, not a PDF.
    const plain = await browser.newContext();
    const other = await plain.newPage();
    await other.goto(base);
    const seenOther = trackPdfs(other);
    await expect(checkPdf(seenOther, spec('x'), 1_000)).rejects.toThrow(/No PDF was opened or downloaded after this step \(0 seen\)/);
    const fetched = await other.evaluate(async (u) => (await fetch(u)).headers.get('content-type'), `${base}/view?doc=1`);
    expect(fetched).toContain('text/html');
  } finally {
    await browser.close();
    server.close();
  }
});
