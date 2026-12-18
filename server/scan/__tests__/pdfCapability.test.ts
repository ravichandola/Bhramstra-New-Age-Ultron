// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { pdfChecksAvailable, resetPdfChecksProbe } from '../pdfCapability';

describe('pdfChecksAvailable', () => {
  beforeEach(resetPdfChecksProbe);
  it('is true when pdfjs-dist resolves', async () => {
    expect(await pdfChecksAvailable()).toBe(true);
  });
  it('is false when it does not, and keeps the answer', async () => {
    expect(await pdfChecksAvailable('pdfjs-dist-that-is-not-installed')).toBe(false);
    expect(await pdfChecksAvailable()).toBe(false);
  });
});
