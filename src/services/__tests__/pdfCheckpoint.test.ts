import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PdfSpec } from '../../pdf/types';

const checkPdfNow = vi.fn();
vi.mock('../../pdf/read', () => ({ checkPdfNow: (...a: unknown[]) => checkPdfNow(...a) }));

import { db } from '../../storage/db';
import { LiveSessionService } from '../liveSessionService';
import { MockSessionService } from '../mockSessionService';

const spec: PdfSpec = { version: 1, from: 'opened', check: { type: 'text', op: 'contains', value: 'Total' } };
const input = (extra: object = {}) => ({ sessionId: 's1', kind: 'pdf' as const, selector: 'body', expectedValue: 'PDF text contains "Total"', pdf: spec, ...extra });

beforeEach(async () => {
  checkPdfNow.mockReset();
  await db.checkpoints.clear();
  await db.actions.clear();
  (globalThis as any).chrome = {
    storage: { local: { get: async () => ({ 'bhramastra:liveCapture': { tabId: 7 } }) } },
    tabs: { get: vi.fn().mockResolvedValue({ url: 'https://x.test/inv?id=3' }), sendMessage: vi.fn() },
  };
});

describe('LiveSessionService PDF checkpoints', () => {
  it('reads the bound tab address, stores the result as facts and keeps the spec', async () => {
    checkPdfNow.mockResolvedValue({ status: 'pass', message: 'found on page 2' });
    const cp = await new LiveSessionService().addCheckpoint(input());
    expect(checkPdfNow).toHaveBeenCalledWith(spec, { file: undefined, tabUrl: 'https://x.test/inv?id=3' });
    expect(cp).toMatchObject({ kind: 'pdf', status: 'pass', actualValue: 'found on page 2', pdf: spec });
    expect((globalThis as any).chrome.tabs.sendMessage).not.toHaveBeenCalled();
    expect(await db.actions.count()).toBe(1);
  });

  it('reads the file the tester chose, and records a failure', async () => {
    checkPdfNow.mockResolvedValue({ status: 'fail', message: 'not found in a.pdf (1 page, 10 characters)' });
    const file = new Blob(['x']);
    const cp = await new LiveSessionService().addCheckpoint(input({ pdfFile: file }));
    expect(checkPdfNow.mock.calls[0]![1].file).toBe(file);
    expect(cp).toMatchObject({ status: 'fail', actualValue: 'not found in a.pdf (1 page, 10 characters)' });
    expect(JSON.stringify(cp)).not.toContain('"pdfFile"');
  });
});

describe('MockSessionService PDF checkpoints', () => {
  it('reads a chosen file for real, and passes the demo check without one', async () => {
    checkPdfNow.mockResolvedValue({ status: 'fail', message: 'not found in x.pdf (1 page, 1 characters)' });
    const failed = await new MockSessionService().addCheckpoint(input({ pdfFile: new Blob(['x']) }));
    expect(failed).toMatchObject({ status: 'fail', actualValue: 'not found in x.pdf (1 page, 1 characters)', pdf: spec });
    const demo = await new MockSessionService().addCheckpoint(input());
    expect(demo).toMatchObject({ status: 'pass', actualValue: 'found' });
    expect(checkPdfNow).toHaveBeenCalledTimes(1);
  });
});
