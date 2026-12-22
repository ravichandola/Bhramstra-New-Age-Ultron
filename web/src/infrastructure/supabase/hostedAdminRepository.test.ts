import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { supabaseHostedAdminRepository } from './hostedAdminRepository';

const CANARY = 'canary-s3cr3t-VALUE-9f2c1';
const make = (data: unknown) => {
  const rpc = vi.fn(async () => ({ data, error: null }));
  return { rpc, repo: supabaseHostedAdminRepository(() => ({ rpc }) as unknown as SupabaseClient) };
};

describe('hosted admin repository', () => {
  it('sends the value once to api_secret_set and returns nothing', async () => {
    const { rpc, repo } = make(null);
    await expect(repo.setSecret('w', 'e', 'API_TOKEN', CANARY)).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith('api_secret_set', { p_workspace: 'w', p_environment: 'e', p_key: 'API_TOKEN', p_value: CANARY });
  });

  it('lists names only: a value in the server answer is dropped', async () => {
    const { repo } = make([{ key: 'API_TOKEN', hasValue: true, updatedAt: '2027-01-02T00:00:00Z', updatedByName: 'Ravi', value: CANARY, secret: CANARY }]);
    const out = await repo.listSecrets('w', 'e');
    expect(out).toEqual([{ key: 'API_TOKEN', hasValue: true, updatedAt: '2027-01-02T00:00:00Z', updatedByName: 'Ravi' }]);
    expect(JSON.stringify(out)).not.toContain(CANARY);
  });

  it('maps usage, retention and domain proofs', async () => {
    expect(await make([{ day: '2027-01-01', sends: '4', runSeconds: 60, storedBytes: 0 }]).repo.usage('w'))
      .toEqual([{ day: '2027-01-01', sends: 4, runSeconds: 60, storedBytes: 0 }]);
    expect(await make(14).repo.retentionDays('w')).toBe(14);
    const { rpc, repo } = make({ id: 'p', host: 'a.example.com', status: 'weird', txtName: '_bhramastra-verify.a.example.com', txtValue: 'bhramastra-verify=x', wellKnownUrl: 'u', wellKnownBody: 'b' });
    expect(await repo.startDomainProof('w', 'a.example.com')).toMatchObject({ status: 'pending', verifiedAt: null });
    expect(rpc).toHaveBeenCalledWith('api_domain_proof_start', { p_workspace: 'w', p_host: 'a.example.com' });
  });

  it('turns a server error into a thrown message', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'Your role in this workspace cannot do that.', code: '42501' } }));
    const repo = supabaseHostedAdminRepository(() => ({ rpc }) as unknown as SupabaseClient);
    await expect(repo.listDomains('w')).rejects.toBeTruthy();
  });
});
