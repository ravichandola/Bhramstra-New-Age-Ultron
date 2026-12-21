import { describe, expect, it } from 'vitest';
import { SAVED_REQUEST_LIMITS, savedContentBytes, savedRequestContentSchema, savedRequestNameSchema } from './savedRequest';

const definition = {
  method: 'GET', url: 'https://api.test/items',
  query: [{ key: 'a', value: '1', enabled: true }], headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
  auth: { type: 'none' }, body: { kind: 'none' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
  source: { kind: 'manual' },
};
const content = (patch: object = {}) => ({ format: 1, definition, variables: [{ key: 'host', value: 'api.test' }], ...patch });
const ok = (value: unknown) => savedRequestContentSchema.safeParse(value).success;

describe('saved request content', () => {
  it('accepts a request with variables', () => {
    expect(ok(content())).toBe(true);
    expect(ok(content({ variables: [] }))).toBe(true);
  });

  it('rejects another format and unknown keys', () => {
    expect(ok(content({ format: 2 }))).toBe(false);
    expect(ok(content({ extra: 1 }))).toBe(false);
  });

  it('leaves out id and revision, so the hash means the content only', () => {
    expect(ok(content({ definition: { ...definition, id: 'x' } }))).toBe(false);
    expect(ok(content({ definition: { ...definition, revision: 1 } }))).toBe(false);
  });

  it('accepts multipart and binary metadata while rejecting file bytes or extra keys', () => {
    const withDefinition = (patch: object) => ok(content({ definition: { ...definition, ...patch } }));
    expect(withDefinition({ auth: { type: 'bearer', values: { token: { secret: 'token' } } } })).toBe(true);
    expect(withDefinition({ auth: { type: 'bearer', values: { token: 'eyJhbGciOi' } } })).toBe(false);
    expect(withDefinition({ auth: { type: 'bearer', values: { token: { secret: 'T' } } } })).toBe(false);
    expect(withDefinition({
      body: {
        kind: 'multipart',
        parts: [
          { kind: 'text', key: 'note', value: 'hi', enabled: true, contentType: 'text/plain' },
          { kind: 'file', key: 'doc', fileRef: 'paper.pdf', enabled: true, contentType: 'application/pdf' },
        ],
      },
    })).toBe(true);
    expect(withDefinition({ body: { kind: 'binary', fileRef: 'paper.pdf', contentType: 'application/pdf' } })).toBe(true);
    expect(withDefinition({
      body: { kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'paper.pdf', enabled: true, value: 'bytes' }] },
    })).toBe(false);
    expect(withDefinition({
      body: { kind: 'binary', fileRef: 'paper.pdf', dataBase64: 'YWJj' },
    })).toBe(false);
    expect(ok(content({ attachments: [] }))).toBe(false);
  });

  it('limits and checks variables', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `v${i}`, value: '' }));
    expect(ok(content({ variables: many(SAVED_REQUEST_LIMITS.variables) }))).toBe(true);
    expect(ok(content({ variables: many(SAVED_REQUEST_LIMITS.variables + 1) }))).toBe(false);
    expect(ok(content({ variables: [{ key: 'a', value: '1' }, { key: 'a', value: '2' }] }))).toBe(false);
    expect(ok(content({ variables: [{ key: '$random', value: '' }] }))).toBe(false);
    expect(ok(content({ variables: [{ key: '  ', value: '' }] }))).toBe(false);
  });

  it('refuses content over the size limit', () => {
    const body = (n: number) => ({ kind: 'raw', mime: 'text/plain', text: 'x'.repeat(n) });
    const sized = (n: number) => content({ definition: { ...definition, body: body(n) } });
    const overhead = savedContentBytes(sized(0));
    expect(ok(sized(SAVED_REQUEST_LIMITS.contentBytes - overhead))).toBe(true);
    expect(ok(sized(SAVED_REQUEST_LIMITS.contentBytes - overhead + 1))).toBe(false);
  });

  it('measures bytes, not characters', () => {
    expect(savedContentBytes('é')).toBe(4);
  });
});

describe('saved request name', () => {
  it('is trimmed and between 1 and 200 characters', () => {
    expect(savedRequestNameSchema.parse('  List items  ')).toBe('List items');
    expect(savedRequestNameSchema.safeParse('   ').success).toBe(false);
    expect(savedRequestNameSchema.safeParse('x'.repeat(200)).success).toBe(true);
    expect(savedRequestNameSchema.safeParse('x'.repeat(201)).success).toBe(false);
  });
});

describe('saved checks', () => {
  const base = () => ({
    format: 1,
    definition: {
      method: 'GET', url: 'https://api.test/x', query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
    },
    variables: [],
  });
  it('old content without checks still parses and keeps its keys', () => {
    const parsed = savedRequestContentSchema.safeParse(base());
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    if (parsed.success) expect(Object.keys(parsed.data)).not.toContain('assertions');
  });
  it('accepts checks and extractions and refuses extras', () => {
    const withChecks = { ...base(), assertions: [{ type: 'status', op: 'eq', value: 200 }], extractions: [{ name: 'token', from: 'jsonPath', expr: '$.access_token' }] };
    expect(savedRequestContentSchema.safeParse(withChecks).success).toBe(true);
    expect(savedRequestContentSchema.safeParse({ ...withChecks, tests: [] }).success).toBe(false);
    expect(savedRequestContentSchema.safeParse({ ...base(), assertions: [{ type: 'status', op: 'eq', value: 20 }] }).success).toBe(false);
  });
});
