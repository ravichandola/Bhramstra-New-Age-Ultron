import { evaluatePdfCheck } from './evaluate';
import { extractPdfFacts, type PdfJs } from './extract';
import type { PdfResult, PdfSpec } from './types';
import { validatePdfSpec } from './validate';

/**
 * pdf.js, loaded the first time a PDF check is run in the side panel (a separate chunk, about 2-3 MB, so the panel
 * does not pay for it until then). The worker file is bundled next to it.
 */
export async function loadPdfJs(): Promise<PdfJs> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  }
  return pdfjs as unknown as PdfJs;
}

/** Where the PDF to check comes from: a file the tester chose, or the address of the tab it is open in. */
export interface PdfSource {
  file?: Blob & { name?: string };
  tabUrl?: string;
}

export interface PdfReadDeps {
  fetch?: typeof fetch;
  pdfjs?: () => Promise<PdfJs>;
}

const URL_NEEDS_FILE = 'This PDF cannot be fetched from the tab (a downloaded or blob: file). Choose the downloaded file.';

/** The file name a response or an address gives. */
export function nameOfPdf(url: string, disposition?: string | null): string {
  const named = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(disposition ?? '')?.[1];
  let name = named ?? '';
  if (!name) {
    try {
      name = new URL(url).pathname.split('/').pop() ?? '';
    } catch {
      name = '';
    }
  }
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

async function bytesOf(source: PdfSource, fetchFn: typeof fetch): Promise<{ bytes: Uint8Array; fileName: string }> {
  if (source.file) return { bytes: new Uint8Array(await source.file.arrayBuffer()), fileName: source.file.name ?? '' };
  const url = source.tabUrl ?? '';
  if (!/^https?:/i.test(url)) throw new Error(URL_NEEDS_FILE);
  let res: Response;
  try {
    res = await fetchFn(url, { credentials: 'include' });
  } catch {
    throw new Error('The PDF could not be fetched from the tab. Choose the downloaded file.');
  }
  if (!res.ok) throw new Error(`The tab's PDF address answered ${res.status}. Choose the downloaded file.`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), fileName: nameOfPdf(res.url || url, res.headers.get('content-disposition')) };
}

/**
 * Reads the PDF and decides the check, for the live check in the side panel. Never throws: a problem with the file
 * (not a PDF, too big, encrypted) is a failed check whose message says so. Nothing read is stored or sent; the
 * message holds facts only.
 */
export async function checkPdfNow(spec: PdfSpec, source: PdfSource, deps: PdfReadDeps = {}): Promise<PdfResult> {
  const problems = validatePdfSpec(spec);
  if (problems.length) return { status: 'fail', message: problems[0]! };
  try {
    const { bytes, fileName } = await bytesOf(source, deps.fetch ?? fetch);
    if (spec.name && !new RegExp(spec.name, 'i').test(fileName)) {
      return { status: 'fail', message: `The PDF "${fileName}" does not have a name like ${spec.name}` };
    }
    const facts = await extractPdfFacts(bytes, await (deps.pdfjs ?? loadPdfJs)(), fileName);
    return evaluatePdfCheck(facts, spec);
  } catch (error) {
    return { status: 'fail', message: error instanceof Error ? error.message : 'The PDF could not be checked.' };
  }
}
