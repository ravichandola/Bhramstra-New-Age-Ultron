import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { supabaseApiRunRepository } from './apiRunRepository';

describe('api run repository', () => {
  it('calls each function with the names and arguments the database expects', async () => {
    const rpc = vi.fn(async (..._a: unknown[]) => ({ data: null, error: null }));
    const r = supabaseApiRunRepository(() => ({ rpc }) as unknown as SupabaseClient);
    await r.start('w', { suiteId: 's', revision: 2, runner: 'cloud', idempotencyKey: 'k' });
    expect(await r.list('w')).toEqual([]);
    await r.open('w', 'r');
    await r.eventsAfter('w', 'r', 7);
    await r.cancel('w', 'r');
    await r.compare('w', 'r');
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['api_run_start', 'api_run_list', 'api_run_open', 'api_run_events_after', 'api_run_cancel', 'api_run_compare']);
    expect(rpc.mock.calls[0]![1]).toEqual({ p_workspace: 'w', p_suite: 's', p_revision: 2, p_environment: null, p_runner: 'cloud', p_idempotency_key: 'k' });
    expect(rpc.mock.calls[3]![1]).toEqual({ p_workspace: 'w', p_run: 'r', p_after_seq: 7 });
  });
});
