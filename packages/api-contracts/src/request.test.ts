import { describe, expect, it } from 'vitest';
import { requestDefinitionSchema, secretRefSchema } from '.';

const request = {
  id: 'products',
  revision: 1,
  method: 'GET',
  url: '{{baseUrl}}/products',
  query: [
    { key: 'tag', value: 'sale', enabled: true },
    { key: 'tag', value: 'new', enabled: false },
  ],
  headers: [
    { key: 'Accept', value: 'application/json', enabled: true },
    { key: 'Accept', value: 'text/plain', enabled: true },
  ],
  auth: { type: 'bearer', values: { token: { secret: 'catalog-token' } } },
  body: { kind: 'none' },
  settings: { followRedirects: true, maxRedirects: 10, timeouts: { connectMs: 10_000, headersMs: 30_000, totalMs: 120_000 } },
};

describe('saved request definition (WB-REQ-02)', () => {
  it('keeps template URLs and ordered, repeated rows with their enabled state', () => {
    expect(requestDefinitionSchema.parse(request)).toEqual(request);
  });

  it.each([
    { kind: 'none' },
    { kind: 'raw', mime: 'application/json', text: '{"name":"Paper"}' },
    { kind: 'urlencoded', fields: request.query },
    { kind: 'multipart', parts: [
      { kind: 'text', key: 'caption', value: 'Paper', enabled: true, contentType: 'text/plain' },
      { kind: 'file', key: 'document', fileRef: 'paper.pdf', enabled: true, contentType: 'application/pdf' },
    ] },
    { kind: 'binary', fileRef: 'paper.pdf', contentType: 'application/pdf' },
  ])('accepts a $kind body', (body) => {
    expect(requestDefinitionSchema.parse({ ...request, body }).body).toEqual(body);
  });

  it.each([
    { method: 'invalid method' },
    { revision: 0 },
    { headers: [{ key: 'Accept', value: 'line one\nline two', enabled: true }] },
    { body: { kind: 'binary', bytes: '123' } },
    { settings: { ...request.settings, maxRedirects: -1 } },
    { settings: { ...request.settings, timeouts: { ...request.settings.timeouts, totalMs: 0 } } },
  ])('rejects invalid request fields %o', (fields) => {
    expect(requestDefinitionSchema.safeParse({ ...request, ...fields }).success).toBe(false);
  });

  it('requires a reference for bearer auth and rejects extra fields in a reference (WB-ENV-02)', () => {
    expect(requestDefinitionSchema.safeParse({
      ...request,
      auth: { type: 'bearer', values: { token: 'example-token' } },
    }).success).toBe(false);
    expect(secretRefSchema.safeParse({ secret: 'catalog-token', value: 'example-token' }).success).toBe(false);
  });
});
