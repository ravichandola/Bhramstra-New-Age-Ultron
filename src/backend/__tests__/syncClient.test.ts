import { describe, expect, it } from 'vitest';
import { RejectedSyncError, RetryableSyncError } from '../sync';
import { syncError } from '../syncClient';
import { recordingPath } from '../testCaseSync';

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
