import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { supabaseHistoryRepository } from './historyRepository';

const content = { format: 1, definition: { method: 'GET', url: 'https://a.test' }, variables: [] } as never;

function repo(data: unknown, error: { message: string; code?: string } | null = null) {
  const rpc = vi.fn(async (..._args: unknown[]) => ({ data, error }));
  return { rpc, repo: supabaseHistoryRepository(() => ({ rpc }) as unknown as SupabaseClient) };
}

describe('history repository', () => {
  it('calls each function with the names the database expects', async () => {
    const { rpc, repo: r } = repo({ id: 'h1', retentionDays: 3 });
    expect(await r.settings('w')).toEqual({ retentionDays: 3 });
    await r.share('w', { content, status: 200, timings: { totalMs: 5 }, runner: 'browser' });
    await r.share('w', { content, status: null, timings: {}, runner: 'cloud', body: { path: 'w/api-history/x', size: 3, contentType: 'text/plain' } });
    await r.remove('w', 'h1');
    expect(rpc.mock.calls).toEqual([
      ['api_history_settings', { p_workspace: 'w' }],
      ['api_history_share', { p_workspace: 'w', p_content: content, p_status: 200, p_timings: { totalMs: 5 }, p_runner: 'browser', p_include_body: false, p_body_ref: null }],
      ['api_history_share', { p_workspace: 'w', p_content: content, p_status: null, p_timings: {}, p_runner: 'cloud', p_include_body: true, p_body_ref: { path: 'w/api-history/x', size: 3, contentType: 'text/plain' } }],
      ['api_history_delete', { p_workspace: 'w', p_id: 'h1' }],
    ]);
  });

  it('lists with a page cursor and treats a null answer as empty', async () => {
    const { rpc, repo: r } = repo(null);
    expect(await r.list('w', '2027-01-01T00:00:00Z')).toEqual([]);
    expect(rpc).toHaveBeenCalledWith('api_history_list', { p_workspace: 'w', p_before: '2027-01-01T00:00:00Z', p_limit: 50 });
  });

  it('says what went wrong in plain words', async () => {
    const { repo: r } = repo(null, { message: 'You can delete your own history entries. An admin can delete any.', code: '42501' });
    await expect(r.remove('w', 'h')).rejects.toThrow(/your own history entries/);
  });
});
