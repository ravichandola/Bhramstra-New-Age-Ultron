import { describe, expect, it } from 'vitest';
import { compiledRequestSchema } from './index.ts';

const request = {
  method: 'GET',
  url: 'https://example.test/data',
  headers: [['Accept', 'application/json']],
  auth: { type: 'none' },
  settings: { followRedirects: true, maxRedirects: 10, timeouts: { connectMs: 10_000, headersMs: 30_000, totalMs: 120_000 } },
};

describe('compiled request contract', () => {
  it('accepts a normalized absolute URL and ordered header pairs', () => {
    expect(compiledRequestSchema.parse(request)).toEqual(request);
  });

  it.each([
    '/relative',
    'https://example.test/data#fragment',
    'https://user@example.test/data',
    'https://{{host}}/data',
    'https://%7B%7Bhost%7D%7D/data',
  ])('rejects an invalid compiled URL (%s)', (url) => {
    expect(compiledRequestSchema.safeParse({ ...request, url }).success).toBe(false);
  });

  it('rejects malformed header names and unsupported header characters', () => {
    expect(compiledRequestSchema.safeParse({ ...request, headers: [['Accept this', 'value']] }).success).toBe(false);
    expect(compiledRequestSchema.safeParse({ ...request, headers: [['Accept', 'line\nbreak']] }).success).toBe(false);
  });
});
