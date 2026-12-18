import { describe, expect, it } from 'vitest';
import { redactRecordingForUpload, redactTestCaseForUpload } from '../backend/redactForUpload';
import type { TestCase } from '../testcase/types';
import type { RecordingSession } from '../types/session';
import { describePdfCheck } from './describe';
import { redactPdfSpec } from './redact';
import type { PdfSpec } from './types';

const text = (value: string, over: Partial<PdfSpec> = {}): PdfSpec => ({ version: 1, from: 'download', check: { type: 'text', op: 'contains', value }, ...over });

describe('redactPdfSpec', () => {
  it('replaces a personal value in the text, the file name and the name pattern', () => {
    const out = JSON.stringify(redactPdfSpec(text('asha@acme.in', { name: 'asha@acme.in' })));
    expect(out).not.toContain('asha@acme.in');
    expect(JSON.stringify(redactPdfSpec({ version: 1, from: 'opened', check: { type: 'fileName', op: 'equals', value: 'asha@acme.in.pdf' } }))).not.toContain('asha@acme.in');
  });

  it('also replaces bare phone digits that the report redaction misses', () => {
    expect(JSON.stringify(redactPdfSpec(text('9876543210')))).not.toContain('9876543210');
  });

  it('keeps a plain value, the page count and the source', () => {
    const plain = text('Total due', { name: 'invoice' });
    expect(redactPdfSpec(plain)).toEqual(plain);
    const pages: PdfSpec = { version: 1, from: 'opened', check: { type: 'pageCount', op: 'equals', value: 2 } };
    expect(redactPdfSpec(pages)).toEqual(pages);
  });

  it('does not change the original', () => {
    const original = text('asha@acme.in');
    redactPdfSpec(original);
    expect(JSON.stringify(original)).toContain('asha@acme.in');
  });
});

const session = { id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;

describe('PDF checks on team upload', () => {
  const phone = text('9876543210');
  const summary = describePdfCheck(phone);

  it('redacts step.pdf and its summaries in the shared test case, not the local one', () => {
    const tc: TestCase = {
      id: 's1', sessionId: 's1', title: 't', objective: '', preconditions: '', status: 'draft', generatedAt: 1,
      steps: [{ id: 'st1', step: 1, action: 'Check', expected: summary, assertion: 'pdf', assertValue: summary, target: 'body', observed: summary, validation: 'inferred', included: true, pdf: phone } as TestCase['steps'][number]],
    };
    const step = JSON.stringify(redactTestCaseForUpload(tc).steps[0]);
    expect(step).not.toContain('9876543210');
    expect(JSON.stringify(tc.steps[0]!.pdf)).toContain('9876543210');
  });

  it('redacts checkpoint.pdf in the recording', () => {
    const rec = JSON.stringify(redactRecordingForUpload({
      session, actions: [],
      checkpoints: [{ id: 'c1', sessionId: 's1', kind: 'pdf', selector: 'body', expectedValue: summary, actualValue: 'found', status: 'pass', createdAt: 1, pdf: phone }],
    }).checkpoints[0]);
    expect(rec).not.toContain('9876543210');
    expect(rec).toContain('"kind":"pdf"');
  });

  it('keeps a plain summary', () => {
    const plain = text('Total due');
    const out = redactRecordingForUpload({
      session, actions: [],
      checkpoints: [{ id: 'c1', sessionId: 's1', kind: 'pdf', selector: 'body', expectedValue: describePdfCheck(plain), actualValue: 'found on page 1', status: 'pass', createdAt: 1, pdf: plain }],
    }).checkpoints[0]!;
    expect(out.expectedValue).toBe('PDF text contains "Total due"');
    expect(out.pdf).toEqual(plain);
  });
});
