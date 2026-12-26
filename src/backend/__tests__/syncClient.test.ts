import { describe, expect, it, vi } from 'vitest';
import { RejectedSyncError, RetryableSyncError } from '../sync';
import { afterKeyFilter, quoteFilterValue, supabaseSyncClient, syncError } from '../syncClient';
import { recordingPath } from '../testCaseSync';

/** The query builder's calls, in order; the query resolves to no rows. */
const calls: Array<[string, ...unknown[]]> = [];
const query: Record<string, (...args: unknown[]) => unknown> = {};
for (const name of ['select', 'eq', 'gte', 'or', 'order']) {
  query[name] = (...args: unknown[]) => {
    calls.push([name, ...args]);
    return query;
  };
}
query.limit = (...args: unknown[]) => {
  calls.push(['limit', ...args]);
  return Promise.resolve({ data: [], error: null });
};
vi.mock('../supabase', () => ({ supabase: () => ({ from: () => query }) }));

describe('syncError', () => {
  it('drops a change the database refused, keeping its message', () => {
    const err = syncError({ code: '42501', message: 'You submitted this test case, so someone else must authorize it.' });
    expect(err).toBeInstanceOf(RejectedSyncError);
    expect(err.message).toBe('You submitted this test case, so someone else must authorize it.');
  });

  it('keeps a change while the server is missing the migration, and says what to do', () => {
    const err = syncError({ code: 'PGRST202', message: 'Could not find the function public.submit_test_case' });
    expect(err).toBeInstanceOf(RetryableSyncError);
    expect(err.message).toMatch(/run the newest migration/);
  });

  it('retries network faults and an expired sign-in', () => {
    expect(syncError({ message: 'TypeError: Failed to fetch' })).toBeInstanceOf(RetryableSyncError);
    expect(syncError({ message: 'JWT expired', status: 401 }).message).toMatch(/Sign in again/);
    expect(syncError({ message: 'bad', status: 400 })).toBeInstanceOf(RejectedSyncError);
  });
});

describe('recordingPath', () => {
  it('puts the file in the workspace folder with a safe name', () => {
    expect(recordingPath('w1', 'rec/1 ?x')).toBe('w1/test-cases/rec_1__x.json');
  });
});

describe('paging filters', () => {
  it('quotes a value so commas, dots, colons and brackets in it are not filter syntax', () => {
    expect(quoteFilterValue('r-1')).toBe('"r-1"');
    expect(quoteFilterValue('a,b.c:d(e)f')).toBe('"a,b.c:d(e)f"');
    expect(quoteFilterValue('say "hi" \\ bye')).toBe('"say \\"hi\\" \\\\ bye"');
  });

  it('asks for rows after the last one: later, or at the same time with a greater id, keeping microseconds', () => {
    expect(afterKeyFilter('2026-12-10T10:00:00.123456+00:00', 'tc,1)')).toBe(
      'updated_at.gt."2026-12-10T10:00:00.123456+00:00",and(updated_at.eq."2026-12-10T10:00:00.123456+00:00",id.gt."tc,1)")',
    );
  });

  it('pages by time then id: from a time for the first page, after the last row for the next', async () => {
    const client = supabaseSyncClient();
    calls.length = 0;
    await client.changes('suites', 'w1', '2026-12-10T10:00:00Z', 500);
    expect(calls).toEqual([
      ['select', '*'], ['eq', 'workspace_id', 'w1'], ['gte', 'updated_at', '2026-12-10T10:00:00Z'],
      ['order', 'updated_at', { ascending: true }], ['order', 'id', { ascending: true }], ['limit', 500],
    ]);
    calls.length = 0;
    await client.changes('suites', 'w1', '2026-12-10T10:00:00Z', 500, 'r9');
    expect(calls.map((c) => c[0])).toEqual(['select', 'eq', 'or', 'order', 'order', 'limit']);
    expect(calls[2]).toEqual(['or', afterKeyFilter('2026-12-10T10:00:00Z', 'r9')]);
    calls.length = 0;
    await client.changes('suites', 'w1', null, 500);
    expect(calls.map((c) => c[0])).toEqual(['select', 'eq', 'order', 'order', 'limit']);
  });
});
