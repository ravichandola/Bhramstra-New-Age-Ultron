// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseAuthorizer } from './supabaseAuthorizer.ts';

function fixture(decision: unknown = { decision: 'DENY', reasonCode: 'shared_execution_disabled' }) {
  const abortSignal = vi.fn(async () => ({ data: decision, error: null }));
  const rpc = vi.fn(() => ({ abortSignal }));
  const getUser = vi.fn(async () => ({ data: { user: { id: 'verified-user' } }, error: null }));
  const db = { auth: { getUser }, rpc } as unknown as Pick<SupabaseClient, 'auth' | 'rpc'>;
  const authorizer = createSupabaseAuthorizer('https://identity.example.test', 'publishable-test-key', () => db);
  return { authorizer, rpc, getUser };
}
const signal = () => new AbortController().signal;

describe('hosted identity adapter (offline contract)', () => {
  it('checks Auth then caller-scoped SQL policy and keeps the shared gate closed', async () => {
    const f = fixture();
    expect(await f.authorizer.authorize('synthetic-token', 'alpha', signal())).toEqual({ ok: false, reason: 'forbidden' });
    expect(f.getUser).toHaveBeenCalledWith('synthetic-token');
    expect(f.rpc).toHaveBeenCalledWith('security_authorize', { p_workspace: 'alpha', p_action: 'run.execute', p_resource: null });
  });
  it('requires the identity returned by Auth to match the policy subject', async () => {
    for (const data of [null, {}, { decision: 'ALLOW', userId: 'other', role: 'owner' }]) {
      expect(await fixture(data).authorizer.authorize('synthetic-token', 'alpha', signal())).toEqual({ ok: false, reason: data && !('decision' in data) ? 'forbidden' : 'unavailable' });
    }
    expect(await fixture({ decision: 'ALLOW', userId: 'verified-user', role: 'tester' }).authorizer.authorize('synthetic-token', 'alpha', signal()))
      .toEqual({ ok: true, userId: 'verified-user', role: 'tester' });
  });
  it('denies an invalid identity and policy outages without echoing exceptions', async () => {
    const f = fixture();
    f.getUser.mockRejectedValue(new Error('SYNTHETIC_SECRET'));
    expect(await f.authorizer.authorize('synthetic-token', 'alpha', signal())).toEqual({ ok: false, reason: 'unavailable' });
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it('rejects insecure identity endpoints and aborted calls', async () => {
    expect(() => createSupabaseAuthorizer('http://identity.example.test', 'public')).toThrow(/HTTPS/);
    const f = fixture();
    expect(await f.authorizer.authorize('token', 'alpha', AbortSignal.abort())).toEqual({ ok: false, reason: 'unavailable' });
    expect(f.getUser).not.toHaveBeenCalled();
  });
});
