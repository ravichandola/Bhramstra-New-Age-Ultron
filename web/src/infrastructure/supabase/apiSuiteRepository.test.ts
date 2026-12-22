import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { supabaseApiSuiteRepository } from './apiSuiteRepository';

const definition = { format: 1 as const, steps: [], data: null };
const row = (over: object = {}) => ({
  id: 's1', name: 'Smoke', revision: 1, headRevision: 1, approvedRevision: null, contentHash: 'h', definition,
  missingSteps: [], createdAt: 't', createdByName: 'Asha', approvedAt: null, approvedByName: null, ...over,
});

function repo(result: { data: unknown; error?: { message: string; code?: string } | null }) {
  const rpc = vi.fn(async (..._args: unknown[]) => ({ data: result.data, error: result.error ?? null }));
  return { rpc, repo: supabaseApiSuiteRepository(() => ({ rpc }) as unknown as SupabaseClient) };
}

describe('api suite repository', () => {
  it('calls each function with the names the database expects', async () => {
    const { rpc, repo: r } = repo({ data: row() });
    await r.list('w');
    await r.create('w', 'Smoke', definition);
    await r.open('w', 's1');
    await r.open('w', 's1', 3);
    await r.save('w', 's1', definition, 1).catch(() => undefined);
    await r.approve('w', 's1', 2);
    await r.rename('w', 's1', 'New');
    await r.remove('w', 's1');
    expect(rpc.mock.calls.map((c) => c[0])).toEqual([
      'api_suite_list', 'api_suite_create', 'api_suite_open', 'api_suite_open', 'api_suite_save',
      'api_suite_approve', 'api_suite_rename', 'api_suite_delete',
    ]);
    expect(rpc.mock.calls[1]).toEqual(['api_suite_create', { p_workspace: 'w', p_name: 'Smoke', p_definition: definition }]);
    expect(rpc.mock.calls[3]).toEqual(['api_suite_open', { p_workspace: 'w', p_id: 's1', p_revision: 3 }]);
    expect(rpc.mock.calls[5]).toEqual(['api_suite_approve', { p_workspace: 'w', p_id: 's1', p_revision: 2 }]);
  });

  it('opens content it cannot read as null instead of failing', async () => {
    const { repo: r } = repo({ data: row({ definition: { format: 9 } }) });
    expect((await r.open('w', 's1')).definition).toBeNull();
    const ok = repo({ data: row() });
    expect((await ok.repo.open('w', 's1')).definition).toEqual(definition);
  });

  it('returns saved, unchanged and conflict outcomes', async () => {
    expect(await repo({ data: { status: 'saved', suite: row({ revision: 2 }) } }).repo.save('w', 's', definition, 1)).toMatchObject({ status: 'saved', suite: { revision: 2 } });
    expect(await repo({ data: { status: 'conflict', head: row({ revision: 3 }) } }).repo.save('w', 's', definition, 1)).toMatchObject({ status: 'conflict', head: { revision: 3 } });
    await expect(repo({ data: { status: 'saved' } }).repo.save('w', 's', definition, 1)).rejects.toThrow(/Something went wrong/);
  });

  it('shows the database message when a call fails', async () => {
    const failing = repo({ data: null, error: { message: 'You wrote this revision, so someone else has to approve it.', code: '42501' } });
    await expect(failing.repo.approve('w', 's', 1)).rejects.toThrow('You wrote this revision, so someone else has to approve it.');
  });

  it('blocks synthetic credentials in suite data before calling create/save RPCs', async () => {
    const marker = 'sk_test_000000000000synthetic55';
    const unsafe = { format: 1 as const, steps: [], data: { rows: [{ token: marker }] } } as never;
    const { rpc, repo: r } = repo({ data: row() });
    await expect(r.create('w', 'Smoke', unsafe)).rejects.toSatisfy(
      (err: Error) => err.message.includes('Blocked possible') && !err.message.includes(marker),
    );
    await expect(r.save('w', 's1', unsafe, 1)).rejects.toSatisfy(
      (err: Error) => err.message.includes('Blocked possible') && !err.message.includes(marker),
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it('treats an empty revision list as none', async () => {
    expect(await repo({ data: null }).repo.revisions('w', 's')).toEqual([]);
  });
});
