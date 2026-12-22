import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { EnvironmentSaveInput } from '../../domain/environments';
import { supabaseEnvironmentRepository } from './environmentRepository';

describe('shared environment repository', () => {
  it('only asks to change auth profiles when the save includes them', async () => {
    const input = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Staging',
      runner: 'browser',
      allowedHosts: [],
      kind: 'staging',
      disposable: false,
      values: [],
      expectedRevision: 1,
    } satisfies EnvironmentSaveInput;
    const { expectedRevision, ...fields } = input;
    const environment = {
      ...fields,
      revision: expectedRevision,
      headRevision: expectedRevision,
      contentHash: 'revision-1',
      createdAt: '2026-01-01T00:00:00Z',
      createdByName: 'Ravi',
    };
    const authProfiles = { staging: { type: 'none' } };
    const rpc = vi.fn<(_fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: null }>>()
      .mockResolvedValueOnce({ data: { status: 'saved', environment: { ...environment, authProfiles } }, error: null })
      .mockResolvedValueOnce({ data: { status: 'saved', environment }, error: null });
    const repository = supabaseEnvironmentRepository(() => ({ rpc }) as unknown as SupabaseClient);

    expect(await repository.save('workspace', input)).toMatchObject({ environment: { authProfiles } });
    expect(rpc.mock.calls[0]?.[1]).not.toHaveProperty('p_auth_profiles');

    expect(await repository.save('workspace', { ...input, authProfiles: {} })).toMatchObject({ environment: { authProfiles: {} } });
    expect(rpc.mock.calls[1]?.[1]).toHaveProperty('p_auth_profiles', {});
  });

  it('blocks synthetic secrets in environment values before calling RPC', async () => {
    const marker = 'sk_test_000000000000synthetic91';
    const rpc = vi.fn();
    const repository = supabaseEnvironmentRepository(() => ({ rpc }) as unknown as SupabaseClient);
    await expect(
      repository.save('workspace', {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'Staging',
        runner: 'browser',
        allowedHosts: [],
        kind: 'staging',
        disposable: false,
        values: [{ key: 'TOKEN', value: marker, secret: false } as never],
        expectedRevision: 1,
      }),
    ).rejects.toSatisfy((err: Error) => err.message.includes('Blocked possible') && !err.message.includes(marker));
    expect(rpc).not.toHaveBeenCalled();
  });
});
