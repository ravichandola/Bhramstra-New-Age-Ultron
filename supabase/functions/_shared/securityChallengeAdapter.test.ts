// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSecurityChallengeDeps } from './securityChallengeAdapter.ts';

function fixture(overrides: Record<string, unknown> = {}) {
  const claims = { iss: 'https://identity.example.test/auth/v1', aud: 'authenticated', sub: 'user', session_id: '00000000-0000-4000-8000-000000000001', exp: Math.floor(Date.now()/1000)+60, aal: 'aal2', ...overrides };
  const auth = { getClaims: vi.fn(async () => ({ data: { claims }, error: null })), getUser: vi.fn(async () => ({ data: { user: { id: 'user' } }, error: null })) };
  const client = (() => ({ auth })) as unknown as (token: string, signal: AbortSignal) => SupabaseClient;
  return createSecurityChallengeDeps({ authUrl: 'https://identity.example.test', origins: [], verifierToken: 'test-verifier', callerClient: client, verifierClient: client });
}
describe('verified MFA provider identity contract', () => {
  it('accepts only the configured issuer, audience, session and live user', async () => {
    expect(await fixture().caller('token', new AbortController().signal).identity()).toMatchObject({ userId: 'user', assurance: 'aal2' });
    for (const bad of [{ iss: 'https://other.example.test/auth/v1' }, { aud: 'service_role' }, { session_id: '' }, { exp: 1 }, { sub: 'other' }, { aal: 'fake' }]) {
      await expect(fixture(bad).caller('token', new AbortController().signal).identity()).rejects.toThrow('security_challenge_unavailable');
    }
  });
  it('remains unavailable without a narrowly scoped verifier identity', () => {
    const client = vi.fn() as unknown as (token: string, signal: AbortSignal) => SupabaseClient;
    expect(createSecurityChallengeDeps({ authUrl: 'https://identity.example.test', origins: [], callerClient: client, verifierClient: client }).configured).toBe(false);
  });
});
