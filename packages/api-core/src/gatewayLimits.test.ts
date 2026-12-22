// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createTokenBuckets, GATEWAY_LIMITS, normalizeHost, validateGatewayRequest } from './gatewayLimits.ts';

function clock(start = 1_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}

describe('token buckets', () => {
  it('lets 5 sends per second to one host through and limits the sixth with a clear message', () => {
    const time = clock();
    const buckets = createTokenBuckets({ now: time.now });
    for (let index = 0; index < 5; index += 1) expect(buckets.take('w1', 'example.com').ok).toBe(true);
    const sixth = buckets.take('w1', 'example.com');
    expect(sixth).toMatchObject({ ok: false, scope: 'host' });
    if (!sixth.ok) {
      expect(sixth.message).toMatch(/example\.com.*5 per second/);
      expect(sixth.retryAfterMs).toBeGreaterThan(0);
      expect(sixth.retryAfterMs).toBeLessThanOrEqual(200);
    }
  });

  it('refills over time and never above the burst', () => {
    const time = clock();
    const buckets = createTokenBuckets({ now: time.now });
    for (let index = 0; index < 5; index += 1) buckets.take('w1', 'example.com');
    time.advance(200);
    expect(buckets.take('w1', 'example.com').ok).toBe(true);
    expect(buckets.take('w1', 'example.com').ok).toBe(false);
    time.advance(60_000);
    for (let index = 0; index < 5; index += 1) expect(buckets.take('w1', 'example.com').ok).toBe(true);
    expect(buckets.take('w1', 'example.com').ok).toBe(false);
  });

  it('keeps hosts and workspaces apart', () => {
    const time = clock();
    const buckets = createTokenBuckets({ now: time.now });
    for (let index = 0; index < 5; index += 1) buckets.take('w1', 'a.example.com');
    expect(buckets.take('w1', 'a.example.com').ok).toBe(false);
    expect(buckets.take('w1', 'b.example.com').ok).toBe(true);
    expect(buckets.take('w2', 'a.example.com').ok).toBe(true);
  });

  it('treats spellings of one host as one host', () => {
    const time = clock();
    const buckets = createTokenBuckets({ now: time.now });
    for (let index = 0; index < 5; index += 1) buckets.take('w1', 'Example.COM.');
    expect(buckets.take('w1', 'example.com').ok).toBe(false);
    expect(normalizeHost('Example.COM.')).toBe('example.com');
  });

  it('limits a workspace across hosts, and a refused send spends nothing', () => {
    const time = clock();
    const buckets = createTokenBuckets({ now: time.now, perWorkspacePerSecond: 6, perHostPerSecond: 5 });
    for (let index = 0; index < 5; index += 1) buckets.take('w1', 'a.example.com');
    expect(buckets.take('w1', 'a.example.com')).toMatchObject({ ok: false, scope: 'host' });
    expect(buckets.take('w1', 'b.example.com').ok).toBe(true);
    expect(buckets.take('w1', 'c.example.com')).toMatchObject({ ok: false, scope: 'workspace' });
  });

  it('fails closed when too many distinct keys are active', () => {
    const time = clock();
    const buckets = createTokenBuckets({ now: time.now, maxKeys: 3 });
    expect(buckets.take('w1', 'a.test').ok).toBe(true);
    expect(buckets.take('w1', 'b.test').ok).toBe(true);
    expect(buckets.take('w1', 'c.test')).toMatchObject({ ok: false, scope: 'capacity' });
    time.advance(10_000);
    expect(buckets.take('w1', 'c.test').ok).toBe(true);
  });

  it('uses 5 per second per host by default', () => {
    expect(GATEWAY_LIMITS.perHostPerSecond).toBe(5);
  });
});

const definition = {
  id: 'r1', revision: 1, method: 'GET', url: 'https://example.com/a', query: [], headers: [],
  auth: { type: 'none' }, body: { kind: 'none' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 5000, totalMs: 10_000 } },
};
const valid = { executionId: 'exec-1', workspaceId: '0b9f3b0e-7a4e-4f4e-9d0e-2f6a3c1f5a11', definition };

describe('validateGatewayRequest', () => {
  it('accepts a well-formed request', () => {
    const result = validateGatewayRequest(valid);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.definition.url).toBe('https://example.com/a');
  });

  it.each([
    ['null', null],
    ['array', []],
    ['no execution id', { ...valid, executionId: undefined }],
    ['execution id with spaces', { ...valid, executionId: 'a b' }],
    ['execution id too long', { ...valid, executionId: 'x'.repeat(100) }],
    ['workspace not a uuid', { ...valid, workspaceId: 'w1' }],
    ['definition missing', { ...valid, definition: undefined }],
    ['definition with an unknown key', { ...valid, definition: { ...definition, extra: 1 } }],
    ['unknown top-level key', { ...valid, approved: true }],
    ['scopes not strings', { ...valid, scopes: { local: { a: 1 } } }],
    ['unknown scope', { ...valid, scopes: { admin: { a: 'b' } } }],
  ])('refuses %s', (_name, body) => {
    expect(validateGatewayRequest(body)).toMatchObject({ ok: false, code: 'invalid_request' });
  });

  it('stops a cloud send that uses an auth secret until hosted secrets exist', () => {
    const result = validateGatewayRequest({
      ...valid, definition: { ...definition, auth: { type: 'bearer', values: { token: { secret: 'API_TOKEN' } } } },
    });
    expect(result).toEqual({ ok: false, code: 'cloud_secrets_unavailable', message: 'Cloud sends need hosted secrets.' });
  });

  it('refuses local files', () => {
    const result = validateGatewayRequest({ ...valid, definition: { ...definition, body: { kind: 'binary', fileRef: 'f1' } } });
    expect(result).toMatchObject({ ok: false, code: 'local_files_unsupported' });
  });

  it('refuses timeouts and redirect counts above the gateway caps', () => {
    const slow = { ...definition, settings: { ...definition.settings, timeouts: { connectMs: 1000, headersMs: 5000, totalMs: GATEWAY_LIMITS.maxTotalMs + 1 } } };
    expect(validateGatewayRequest({ ...valid, definition: slow })).toMatchObject({ ok: false, code: 'limit_exceeded' });
    const hops = { ...definition, settings: { ...definition.settings, followRedirects: true, maxRedirects: 11 } };
    expect(validateGatewayRequest({ ...valid, definition: hops })).toMatchObject({ ok: false, code: 'limit_exceeded' });
  });

  it('never echoes the submitted values in an error', () => {
    const result = validateGatewayRequest({ ...valid, scopes: { local: { token: 5 } }, definition: { ...definition, url: 'https://x.test/?k=SECRET-CANARY', extra: 'SECRET-CANARY' } });
    expect(JSON.stringify(result)).not.toContain('SECRET-CANARY');
  });
});
