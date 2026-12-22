// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { handleCiApiPublish } from '../functions/_shared/ciApiPublish';

const TOKEN = `bhci_${'cd'.repeat(32)}`;
const req = (auth: string | undefined, body: string, method = 'POST') =>
  new Request('https://x.supabase.co/functions/v1/ci-api-publish', { method, headers: auth ? { authorization: auth } : {}, ...(method === 'POST' ? { body } : {}) });

describe('ci-api-publish Edge Function', () => {
  it('sends only the token hash and the summary to the database', async () => {
    const rpc = vi.fn(async () => ({ ok: true }));
    const res = await handleCiApiPublish(req(`Bearer ${TOKEN}`, '{"a":1}'), { rpc });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(createHash('sha256').update(TOKEN).digest('hex'), { a: 1 });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(TOKEN);
  });
  it.each([
    ['no token', undefined, '{}', 'POST', 401],
    ['a malformed token', 'Bearer abc', '{}', 'POST', 401],
    ['bad JSON', `Bearer ${TOKEN}`, '{nope', 'POST', 400],
    ['GET', `Bearer ${TOKEN}`, '', 'GET', 405],
    ['a huge body', `Bearer ${TOKEN}`, 'x'.repeat(40_000), 'POST', 413],
  ])('answers %s', async (_n, auth, body, method, status) => {
    const rpc = vi.fn();
    expect((await handleCiApiPublish(req(auth, body, method), { rpc })).status).toBe(status);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('answers 401 for a revoked token, 422 for a refused summary and 503 for a database failure', async () => {
    expect((await handleCiApiPublish(req(`Bearer ${TOKEN}`, '{}'), { rpc: async () => null })).status).toBe(401);
    expect((await handleCiApiPublish(req(`Bearer ${TOKEN}`, '{}'), { rpc: async () => { throw new Error('The summary is not valid.'); } })).status).toBe(422);
    const down = await handleCiApiPublish(req(`Bearer ${TOKEN}`, '{}'), { rpc: async () => { throw new Error('connection reset at 10.0.0.1'); } });
    expect(down.status).toBe(503);
    expect(await down.text()).not.toContain('10.0.0.1');
  });
});
