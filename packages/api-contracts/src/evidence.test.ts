import { describe, expect, it } from 'vitest';
import {
  EVIDENCE_LIMITS, evidenceCandidatesRequestSchema, evidenceCandidatesResponseSchema, redactedExchangeSchema,
} from './evidence.ts';

const exchange = {
  id: 'ex-1', stepRef: 'step-1', method: 'POST', url: 'https://shop.test/orders?token=***&page=***',
  status: 201, contentType: 'application/json', startedAt: 1_000, durationMs: 120,
};
const workspaceId = '11111111-1111-4111-8111-111111111111';

describe('redacted exchange', () => {
  it('accepts method, masked URL, status, content type and timing', () => {
    expect(redactedExchangeSchema.parse(exchange)).toMatchObject({ method: 'POST', status: 201 });
  });
  it('refuses any field that could carry a body, cookie or authorization', () => {
    for (const extra of ['body', 'requestBody', 'cookie', 'cookies', 'authorization', 'headers', 'responseBody']) {
      expect(redactedExchangeSchema.safeParse({ ...exchange, [extra]: 'x' }).success, extra).toBe(false);
    }
  });
  it('refuses a URL with a real query value, credentials or a fragment', () => {
    for (const url of [
      'https://shop.test/orders?token=abc123', 'https://u:p@shop.test/orders', 'https://shop.test/orders#frag', 'ftp://x/y',
      'https://shop.test/orders?a=***&b=real',
    ]) {
      expect(redactedExchangeSchema.safeParse({ ...exchange, url }).success, url).toBe(false);
    }
    expect(redactedExchangeSchema.safeParse({ ...exchange, url: 'https://shop.test/orders?flag' }).success).toBe(true);
  });
  it('keeps only names for body keys, within limits', () => {
    expect(redactedExchangeSchema.safeParse({ ...exchange, requestBodyKeys: ['sku', 'qty'] }).success).toBe(true);
    const many = Array.from({ length: EVIDENCE_LIMITS.bodyKeys + 1 }, (_, i) => `k${i}`);
    expect(redactedExchangeSchema.safeParse({ ...exchange, requestBodyKeys: many }).success).toBe(false);
  });
});

describe('EVIDENCE_CANDIDATES message', () => {
  const request = { type: 'BHRAMASTRA_WORKBENCH_EVIDENCE_CANDIDATES', version: 1, workspaceId, stepRef: 'step-1' };
  it('keeps the bridge protocol at 1', () => {
    expect(evidenceCandidatesRequestSchema.safeParse(request).success).toBe(true);
    expect(evidenceCandidatesRequestSchema.safeParse({ ...request, version: 2 }).success).toBe(false);
  });
  it('answers needs_capture without exchanges, or ready with them', () => {
    const base = { type: 'BHRAMASTRA_WORKBENCH_EVIDENCE_CANDIDATES_RESULT', version: 1 };
    expect(evidenceCandidatesResponseSchema.safeParse({ ...base, status: 'needs_capture', exchanges: [] }).success).toBe(true);
    expect(evidenceCandidatesResponseSchema.safeParse({ ...base, status: 'ready', exchanges: [exchange] }).success).toBe(true);
    expect(evidenceCandidatesResponseSchema.safeParse({ ...base, status: 'ready', exchanges: [{ ...exchange, body: 'x' }] }).success).toBe(false);
  });
});
