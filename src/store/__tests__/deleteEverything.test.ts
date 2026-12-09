import { beforeEach, describe, expect, it, vi } from 'vitest';

const purge = vi.fn(async (_profile?: string) => {});
vi.mock('../../services/regressionService', async (original) => ({
  ...(await original<typeof import('../../services/regressionService')>()),
  purgeCompanionData: (profile?: string) => purge(profile),
}));

import { clearAllDatabases, db } from '../../storage/db';
import { deleteEverything } from '../deleteData';
import { useRegressionStore } from '../useRegressionStore';
import { useSuiteStore } from '../useSuiteStore';

describe('delete everything covers the regression suite', () => {
  beforeEach(async () => {
    await db.open();
    await clearAllDatabases();
    purge.mockClear();
  });

  it('empties suites and runs, resets the live panel state and asks the companion to remove run files and the saved login', async () => {
    await useSuiteStore.getState().load();
    await useSuiteStore.getState().setAuthProfile('staging.example.com');
    await useSuiteStore.getState().saveRun({
      id: 'run-12345678', suiteId: 'default-suite', startedAt: 1, durationMs: 1, baseUrl: '', outcome: 'completed',
      summary: { total: 0, passed: 0, failed: 0, flaky: 0, skipped: 0 }, results: [],
    });
    useRegressionStore.getState().setCredentials({ username: 'alice', password: 'S3cret!pw' });
    expect(await db.suites.count()).toBe(1);
    expect(await db.regressionRuns.count()).toBe(1);

    await deleteEverything();

    expect(await db.suites.count()).toBe(0);
    expect(await db.regressionRuns.count()).toBe(0);
    expect(useSuiteStore.getState()).toMatchObject({ suite: null, runs: [] });
    expect(useRegressionStore.getState().credentials).toEqual({ username: '', password: '' });
    expect(purge).toHaveBeenCalledWith('staging.example.com');
  });
});
