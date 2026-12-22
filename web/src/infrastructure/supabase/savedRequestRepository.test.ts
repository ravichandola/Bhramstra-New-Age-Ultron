import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { supabaseSavedRequestRepository } from './savedRequestRepository';

const content = {
  format: 1,
  definition: {
    method: 'GET', url: 'https://a.test', query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1, headersMs: 1, totalMs: 1 } },
  },
  variables: [],
} as never;
const row = (over: object = {}) => ({
  id: 'r1', name: 'R', folderId: 'f1', revision: 1, headRevision: 1, contentHash: 'h', createdAt: 't', createdByName: 'Asha', content, ...over,
});

function repo(result: { data: unknown; error?: { message: string; code?: string } | null }) {
  const rpc = vi.fn(async (..._args: unknown[]) => ({ data: result.data, error: result.error ?? null }));
  return { rpc, repo: supabaseSavedRequestRepository(() => ({ rpc }) as unknown as SupabaseClient) };
}

describe('saved request repository', () => {
  it('calls each function with the names the database expects', async () => {
    const { rpc, repo: r } = repo({ data: null });
    await r.tree('w');
    await r.createFolder('w', null, 'Shop');
    await r.renameFolder('w', 'f', 'Store');
    await r.deleteFolder('w', 'f');
    await r.rename('w', 'r', 'New');
    await r.move('w', 'r', 'f2');
    await r.remove('w', 'r');
    expect(rpc.mock.calls).toEqual([
      ['api_saved_tree', { p_workspace: 'w' }],
      ['api_create_folder', { p_workspace: 'w', p_parent: null, p_name: 'Shop' }],
      ['api_rename_folder', { p_workspace: 'w', p_id: 'f', p_name: 'Store' }],
      ['api_delete_folder', { p_workspace: 'w', p_id: 'f' }],
      ['api_rename_request', { p_workspace: 'w', p_id: 'r', p_name: 'New' }],
      ['api_move_request', { p_workspace: 'w', p_id: 'r', p_folder: 'f2' }],
      ['api_delete_request', { p_workspace: 'w', p_id: 'r' }],
    ]);
  });

  it('opens a head or a revision, and reads content it understands', async () => {
    const { rpc, repo: r } = repo({ data: row() });
    expect((await r.open('w', 'r')).content?.format).toBe(1);
    await r.open('w', 'r', 3);
    expect(rpc.mock.calls.map((c) => c[1])).toEqual([
      { p_workspace: 'w', p_id: 'r', p_revision: null },
      { p_workspace: 'w', p_id: 'r', p_revision: 3 },
    ]);
  });

  it('gives null content for something it cannot read', async () => {
    for (const bad of [{ format: 2 }, null, 'text', { ...(content as object), extra: 1 }]) {
      const { repo: r } = repo({ data: row({ content: bad }) });
      expect((await r.open('w', 'r')).content).toBeNull();
    }
  });

  it('creates and duplicates, returning the opened request', async () => {
    const { rpc, repo: r } = repo({ data: row() });
    expect((await r.create('w', 'f1', 'R', content)).id).toBe('r1');
    expect((await r.duplicate('w', 'r1', 'R copy')).id).toBe('r1');
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['api_create_request', 'api_duplicate_request']);
    expect(rpc.mock.calls[0]![1]).toEqual({ p_workspace: 'w', p_folder: 'f1', p_name: 'R', p_content: content });
  });

  it('maps the three save outcomes', async () => {
    for (const status of ['saved', 'unchanged'] as const) {
      const { repo: r } = repo({ data: { status, request: row({ revision: 2 }) } });
      expect(await r.save('w', 'r1', content, 1)).toMatchObject({ status, request: { revision: 2 } });
    }
    const { rpc, repo: r } = repo({ data: { status: 'conflict', head: row({ headRevision: 5 }) } });
    expect(await r.save('w', 'r1', content, 1)).toMatchObject({ status: 'conflict', head: { headRevision: 5 } });
    expect(rpc).toHaveBeenCalledWith('api_save_request', { p_workspace: 'w', p_id: 'r1', p_content: content, p_expected_revision: 1 });
  });

  it('refuses an answer it does not understand', async () => {
    const { repo: r } = repo({ data: { status: 'saved' } });
    await expect(r.save('w', 'r1', content, 1)).rejects.toThrow(/went wrong/);
  });

  it('lists revisions, and an empty answer is an empty list', async () => {
    const { rpc, repo: r } = repo({ data: null });
    expect(await r.revisions('w', 'r1')).toEqual([]);
    await r.revisions('w', 'r1', 4);
    expect(rpc).toHaveBeenLastCalledWith('api_request_revisions', { p_workspace: 'w', p_id: 'r1', p_before: 4 });
  });

  it('blocks synthetic credentials before calling save/create RPCs without echoing values', async () => {
    const marker = 'sk_test_000000000000synthetic88';
    const unsafe = {
      ...(content as object),
      variables: [{ key: 'API_KEY', value: marker }],
    } as never;
    const { rpc, repo: r } = repo({ data: row() });
    await expect(r.create('w', 'f1', 'R', unsafe)).rejects.toSatisfy(
      (err: Error) => err.message.includes('Blocked possible') && !err.message.includes(marker),
    );
    await expect(r.save('w', 'r1', unsafe, 1)).rejects.toSatisfy(
      (err: Error) => err.message.includes('Blocked possible') && !err.message.includes(marker),
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it('words database errors for people', async () => {
    const { repo: r } = repo({ data: null, error: { message: 'API Workbench is disabled for this workspace.', code: '42501' } });
    await expect(r.tree('w')).rejects.toThrow('API Workbench is disabled for this workspace.');
    const fetchError = repo({ data: null, error: { message: 'Failed to fetch' } });
    await expect(fetchError.repo.tree('w')).rejects.toThrow(/Could not reach the server/);
    const missing = repo({ data: null, error: { message: 'function not found', code: 'PGRST202' } });
    await expect(missing.repo.tree('w')).rejects.toThrow(/missing the workspace update/);
  });
});
