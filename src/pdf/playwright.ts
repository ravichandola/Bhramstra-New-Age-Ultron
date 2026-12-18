import { evaluatePdfCheck } from './evaluate';
import { extractPdfFacts } from './extract';
import type { PdfSpec } from './types';

/**
 * The Playwright side of a PDF check. Nothing is downloaded a second time: the spec watches the downloads and the
 * PDF responses the browser already made (so cookies, POST exports, one-time links and blob: downloads all work),
 * then reads the newest match with pdf.js and decides with the same evaluator the side panel uses. The check itself
 * travels as JSON data, never as code.
 */

export const PDFJS_VERSION = '6.5.438';

/** Written once per spec, before the first test. Needs `type Page` imported from Playwright. */
export function pdfHelperLines(): string[] {
  return [
    `// PDF checks read the PDF the browser downloaded or opened. They need pdfjs-dist: npm i -D pdfjs-dist@${PDFJS_VERSION}`,
    `const BHRAMASTRA_PDF_READ = ${extractPdfFacts.toString()};`,
    `const BHRAMASTRA_PDF_EVAL = ${evaluatePdfCheck.toString()};`,
    'type SeenPdf = { name: string; url: string; from: "download" | "opened"; read: () => Promise<Uint8Array> };',
    'function trackPdfs(page: Page): SeenPdf[] {',
    '  const seen: SeenPdf[] = [];',
    '  const watch = (p: Page) => {',
    "    p.on('download', (download) => {",
    "      seen.push({ name: download.suggestedFilename(), url: download.url(), from: 'download', read: async () => (await import('node:fs/promises')).readFile((await download.path()) as string) });",
    '    });',
    "    p.on('response', (response) => {",
    "      if (!/application\\/pdf/i.test(response.headers()['content-type'] ?? '')) return;",
    "      const disposition = /filename\\*?=(?:UTF-8'')?\"?([^\";]+)/i.exec(response.headers()['content-disposition'] ?? '')?.[1];",
    "      const last = new URL(response.url()).pathname.split('/').pop() ?? '';",
    '      let name = disposition ?? last;',
    '      try { name = decodeURIComponent(name); } catch { /* keep the raw name */ }',
    "      seen.push({ name, url: response.url(), from: 'opened', read: async () => new Uint8Array(await response.body()) });",
    '    });',
    '  };',
    '  page.context().pages().forEach(watch);',
    "  page.context().on('page', watch);",
    '  return seen;',
    '}',
    'async function checkPdf(seen: SeenPdf[], spec: { from: string; name?: string; check: object }, timeout = 15000): Promise<void> {',
    '  const deadline = Date.now() + timeout;',
    '  let last = `No PDF was downloaded after this step (${seen.length} seen).`;',
    '  const facts = new Map<SeenPdf, unknown>();',
    '  do {',
    '    // A PDF opened in a tab may also arrive as a download (a headless browser downloads it), so both count for "opened".',
    "    const pattern = spec.name ? new RegExp(spec.name, 'i') : null;",
    "    const match = [...seen].reverse().find((s) => (spec.from === 'download' ? s.from === 'download' : true) && (!pattern || pattern.test(s.name)));",
    '    if (match) {',
    '      try {',
    '        if (!facts.has(match)) {',
    "          let pdfjs: any;",
    '          try {',
    "            pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');",
    '          } catch {',
    `            throw new Error('PDF checks need \`pdfjs-dist\`: npm i -D pdfjs-dist@${PDFJS_VERSION}');`,
    '          }',
    '          facts.set(match, await BHRAMASTRA_PDF_READ(await match.read(), pdfjs, match.name));',
    '        }',
    '        const result = BHRAMASTRA_PDF_EVAL(facts.get(match), spec);',
    "        if (result.status === 'pass') return;",
    '        last = result.message;',
    '      } catch (error) {',
    '        last = (error as Error).message;',
    "        if (last.startsWith('PDF checks need')) throw error;",
    '      }',
    '    } else {',
    '      last = `No PDF was ${spec.from === "download" ? "downloaded" : "opened or downloaded"}${spec.name ? " with a name like " + spec.name : ""} after this step (${seen.length} seen).`;',
    '    }',
    '    await new Promise((resolve) => setTimeout(resolve, 250));',
    '  } while (Date.now() < deadline);',
    '  throw new Error(`PDF check failed: ${last}`);',
    '}',
    '',
  ];
}

/** The call for one PDF check. The spec is data. */
export function pdfCheckLines(spec: PdfSpec, indent: string, timeoutMs = 15000): string[] {
  return [`${indent}await checkPdf(pdfs, ${JSON.stringify(spec)}, ${timeoutMs});`];
}

/** The line that starts watching for PDFs; written at the start of a test that has a PDF check. */
export const PDF_TRACK_LINE = '  const pdfs = trackPdfs(page);';
