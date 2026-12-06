import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { SCAN_SCHEMA_VERSION, type ScanRun } from '../contracts';
import { clearScanDatabase, clearSessionDatabase, db } from '../../storage/db';
import {
  claimScanRun,
  getLatestScanRun,
  getScanRun,
  hydrateScanRunWithStaleCheck,
  putScanRunMonotonic,
  ScanClaimConflictError,
  updateScanRunMonotonic,
} from '../../storage/scanStore';

function makeRun(overrides: Partial<ScanRun> = {}): ScanRun {
  return {
    schemaVersion: SCAN_SCHEMA_VERSION,
    runId: 'run-1',
    requestId: 'req-1',
    windowId: 10,
    tabId: 100,
    mode: 'quick',
    sanitizedTarget: 'http://127.0.0.1:4174/',
    origin: 'http://127.0.0.1:4174',
    domainProfileId: 'generic',
    domainProfileVersion: '1.0.0',
    status: 'running',
    sequence: 1,
    startedAt: 1000,
    updatedAt: 1000,
    deadlineAt: 6000,
    finishedAt: null,
    progress: {
      attemptedPages: 0,
      maxPages: 1,
      probedLinks: 0,
      maxLinkProbes: 0,
      currentCheck: 'Starting',
    },
    pages: [],
    coverageEvents: [],
    ...overrides,
  };
}

describe('Dexie V1->V2 upgrade and scanStore transactional guarantees', () => {
  beforeEach(async () => {
    await clearSessionDatabase();
    await clearScanDatabase();
  });

  it('upgrades an existing V1 database to V2 without losing sessions, actions, or checkpoints and keeps scan retention separate', async () => {
    db.close();
    await Dexie.delete('bhramastra_panel_db');

    // Create and seed V1 database
    const v1Db = new Dexie('bhramastra_panel_db');
    v1Db.version(1).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
    });
    await v1Db.open();
    await v1Db.table('sessions').put({
      id: 'v1-sess',
      targetId: 'qa',
      targetLabel: 'QA',
      origin: 'qa.example.com',
      entryRoute: '/orders',
      status: 'stopped',
      collector: 'Stopped',
      startedAt: 500,
      stoppedAt: 900,
      segments: [],
      gaps: [],
    });
    await v1Db.table('actions').put({
      id: 'v1-act',
      sessionId: 'v1-sess',
      step: 1,
      kind: 'click',
      label: 'Click Save',
      timestamp: 600,
      selector: '#save',
      durationMs: 20,
      result: 'Clicked',
    });
    await v1Db.table('checkpoints').put({
      id: 'v1-cp',
      sessionId: 'v1-sess',
      kind: 'visible',
      selector: '#save',
      expectedValue: 'Save',
      actualValue: 'Visible',
      status: 'pass',
      createdAt: 700,
    });
    v1Db.close();

    // Open V2 database
    await db.open();
    expect(await db.sessions.get('v1-sess')).toBeDefined();
    expect(await db.actions.get('v1-act')).toBeDefined();
    expect(await db.checkpoints.get('v1-cp')).toBeDefined();

    await claimScanRun(makeRun({ runId: 'v2-scan', requestId: 'req-v2' }), 1500);
    expect(await getScanRun('v2-scan')).not.toBeNull();

    // Clearing session database must NOT delete scanRuns
    await clearSessionDatabase();
    expect(await db.sessions.count()).toBe(0);
    expect(await getScanRun('v2-scan')).not.toBeNull();
  });

  it('rejects simultaneous scans in the same window and deduplicates identical requestId', async () => {
    const first = await claimScanRun(makeRun({ runId: 'run-a', requestId: 'req-a', windowId: 1 }), 1200);
    expect(first.deduplicated).toBe(false);

    // Same requestId returns deduplicated existing run
    const dup = await claimScanRun(makeRun({ runId: 'run-b', requestId: 'req-a', windowId: 1 }), 1300);
    expect(dup.deduplicated).toBe(true);
    expect(dup.run.runId).toBe('run-a');

    // Different requestId in same window while active throws ScanClaimConflictError
    await expect(
      claimScanRun(makeRun({ runId: 'run-c', requestId: 'req-c', windowId: 1 }), 1400)
    ).rejects.toThrow(ScanClaimConflictError);

    // Different window can run concurrently
    const win2 = await claimScanRun(makeRun({ runId: 'run-win2', requestId: 'req-win2', windowId: 2 }), 1400);
    expect(win2.run.runId).toBe('run-win2');
  });

  it('enforces monotonic sequence updates and immutable terminal states', async () => {
    await claimScanRun(makeRun({ runId: 'run-m', requestId: 'req-m', sequence: 2 }), 1100);

    // Stale sequence (<= 2) is ignored
    const stale = await putScanRunMonotonic(
      makeRun({
        runId: 'run-m',
        requestId: 'req-m',
        sequence: 2,
        progress: {
          attemptedPages: 1,
          maxPages: 1,
          probedLinks: 0,
          maxLinkProbes: 0,
          currentCheck: 'Stale write',
        },
      })
    );
    expect(stale.progress.currentCheck).toBe('Starting');

    // Higher sequence applies
    const updated = await updateScanRunMonotonic('run-m', (cur) => ({
      ...cur,
      status: 'completed',
      finishedAt: 2000,
      updatedAt: 2000,
      progress: { ...cur.progress, attemptedPages: 1, currentCheck: 'Completed' },
    }));
    expect(updated?.status).toBe('completed');
    expect(updated?.sequence).toBe(3);

    // Late update after terminal status is ignored
    const afterTerminal = await putScanRunMonotonic(
      makeRun({
        runId: 'run-m',
        requestId: 'req-m',
        status: 'running',
        sequence: 99,
      })
    );
    expect(afterTerminal.status).toBe('completed');
    expect(afterTerminal.sequence).toBe(3);
  });

  it('marks expired Quick runs as interrupted on hydration', async () => {
    await claimScanRun(
      makeRun({
        runId: 'run-stale',
        requestId: 'req-stale',
        status: 'running',
        startedAt: 1000,
        deadlineAt: 6000,
      }),
      2000
    );

    const hydrated = await hydrateScanRunWithStaleCheck('run-stale', 10, 7500);
    expect(hydrated?.status).toBe('interrupted');
    expect(hydrated?.terminalReason).toBe('worker_restarted');

    const latest = await getLatestScanRun(10);
    expect(latest?.status).toBe('interrupted');
  });
});
