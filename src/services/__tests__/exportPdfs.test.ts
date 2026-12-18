// @vitest-environment node
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { buildPdf } from '../../pdf/__tests__/fixtures';
import { pdfCheckLines, pdfHelperLines } from '../../pdf/playwright';
import type { PdfSpec } from '../../pdf/types';
import { buildPlaywrightSpec } from '../exportService';

const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
const spec: PdfSpec = { version: 1, from: 'download', check: { type: 'text', op: 'contains', value: 'Total due' } };
const cp = (id: string, createdAt: number, extra: any = {}): any => ({
  id, sessionId: 's', kind: 'pdf', selector: 'body', expectedValue: '', actualValue: '', status: 'pass', createdAt, pdf: spec, ...extra,
});
const act = (step: number, c: any): any => ({ id: `a${step}`, sessionId: 's', step, kind: 'checkpoint', label: 'cp', timestamp: c.createdAt, selector: c.selector, durationMs: 0, result: 'Passed' });
const build = (cps: any[], regression = false) => buildPlaywrightSpec(session, cps.map((c, i) => act(i + 1, c)), cps, regression ? { regression: true } as any : undefined);

describe('PDF checks in an exported spec', () => {
  it('writes the helpers once, tracks PDFs from the start and imports Page', () => {
    const out = build([cp('c1', 100), cp('c2', 110)]);
    expect(out.match(/function trackPdfs/g)).toHaveLength(1);
    expect(out.match(/async function checkPdf/g)).toHaveLength(1);
    expect(out.match(/await checkPdf\(/g)).toHaveLength(2);
    expect(out.split('\n')[0]).toContain('type Page');
    expect(out.indexOf('const pdfs = trackPdfs(page);')).toBeLessThan(out.indexOf('page.goto'));
    expect(out).toContain('npm i -D pdfjs-dist@');
    expect(out).toContain('PDF checks need `pdfjs-dist`');
  });

  it('has nothing PDF related without a PDF check', () => {
    const out = buildPlaywrightSpec(session, [], []);
    expect(out).not.toMatch(/pdf/i);
  });

  it('passes the spec as JSON data, with the step wait when it has one', () => {
    expect(build([cp('c1', 100)])).toContain(`await checkPdf(pdfs, ${JSON.stringify(spec)}, 15000);`);
    const action = { ...act(1, cp('c1', 100)), timeoutSec: 30 };
    const out = buildPlaywrightSpec(session, [action], [cp('c1', 100)]);
    expect(out).toMatch(/await checkPdf\(.*, 30000\);/);
  });

  it('keeps hostile values as data, never code', () => {
    const evil: PdfSpec = { ...spec, check: { type: 'text', op: 'contains', value: '"); process.exit(1); //' } };
    const lines = pdfCheckLines(evil, '', 1000);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(JSON.stringify(evil));
  });

  it('throws in the spec for a PDF check with no valid details', () => {
    const out = build([cp('c1', 100, { pdf: undefined })]);
    expect(out).toContain("throw new Error('Unsupported check: this PDF check has no valid details");
    expect(out).not.toContain('await checkPdf(pdfs');
  });
});

describe('the PDF helper source', () => {
  const lines = pdfHelperLines();
  const source = lines.join('\n');

  it('inlines the same reader and evaluator, with nothing imported at the top', () => {
    expect(source).toContain('async function extractPdfFacts');
    expect(source).toContain('function evaluatePdfCheck');
    expect(source).not.toMatch(/__name|__vite|__vi_import/);
    expect(source).not.toMatch(/^import /m);
  });

  it('is valid TypeScript', () => {
    const out = ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
    expect(out.diagnostics).toEqual([]);
  });

  it('runs: a tracked download passes and fails like the panel evaluator', async () => {
    // The TypeScript in the generated spec is checked by Playwright's own transpile; here the plain function parts
    // are rebuilt from their source and run against a real PDF.
    const evalSource = lines.find((l) => l.startsWith('const BHRAMASTRA_PDF_EVAL'))!.replace(/^const BHRAMASTRA_PDF_EVAL = /, '').replace(/;$/, '');
    const readSource = lines.find((l) => l.startsWith('const BHRAMASTRA_PDF_READ'))!.replace(/^const BHRAMASTRA_PDF_READ = /, '').replace(/;$/, '');
    const read = new Function(`return (${readSource})`)() as (b: Uint8Array, p: unknown, n: string) => Promise<any>;
    const evaluate = new Function(`return (${evalSource})`)() as (f: unknown, s: PdfSpec) => { status: string; message: string };
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const facts = await read(buildPdf([['Invoice', 'Total due $5']]), pdfjs, 'inv.pdf');
    expect(evaluate(facts, spec)).toMatchObject({ status: 'pass' });
    expect(evaluate(facts, { ...spec, check: { type: 'text', op: 'contains', value: 'Refund' } })).toMatchObject({ status: 'fail' });
  });
});
