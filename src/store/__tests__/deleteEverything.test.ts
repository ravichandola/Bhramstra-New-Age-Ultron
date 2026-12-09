import { beforeEach, describe, expect, it, vi } from 'vitest';

const purge = vi.fn(async (_profile?: string) => {});
vi.mock('../../services/regressionService', async (original) => ({
  ...(await original<typeof import('../../services/regressionService')>()),
  purgeCompanionData: (profile?: string) => purge(profile),
}));

import { clearAllDatabases, db } from '../../storage/db';
import { deleteEverything } from '../deleteData';
import { generateTestCase } from '../../testcase/generate';
import type { ActionItem, RecordingSession } from '../../types/session';
import { useManualStore } from '../useManualStore';
import { useRegressionStore } from '../useRegressionStore';
import { useSuiteStore } from '../useSuiteStore';

const aSession = { id: 'a', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;
const anAction = { id: 'x', sessionId: 'a', step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok' } as ActionItem;
const tcWithId = (id: string) => ({ ...generateTestCase({ ...aSession, id }, [{ ...anAction, sessionId: id }], []), status: 'approved' as const });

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
    await useManualStore.getState().load();
    await useManualStore.getState().create('Smoke');
    await useManualStore.getState().addCases(['a']);
    await useManualStore.getState().start([tcWithId('a')]);
    expect(await db.suites.count()).toBe(1);
    expect(await db.regressionRuns.count()).toBe(1);
    expect(await db.manualSuites.count()).toBe(1);
    expect(await db.manualRuns.count()).toBe(1);

    await deleteEverything();

    expect(await db.suites.count()).toBe(0);
    expect(await db.regressionRuns.count()).toBe(0);
    expect(await db.manualSuites.count()).toBe(0);
    expect(await db.manualRuns.count()).toBe(0);
    expect(useManualStore.getState()).toMatchObject({ suite: null, runs: [] });
    expect(useSuiteStore.getState()).toMatchObject({ suite: null, runs: [] });
    expect(useRegressionStore.getState().credentials).toEqual({ username: '', password: '' });
    expect(purge).toHaveBeenCalledWith('staging.example.com');
  });
});
