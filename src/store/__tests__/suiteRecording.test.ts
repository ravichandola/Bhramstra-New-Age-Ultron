import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllDatabases, db, saveSessionRunSnapshot } from '../../storage/db';
import { generateTestCase } from '../../testcase/generate';
import type { ActionItem, RecordingRunSnapshot, RecordingSession } from '../../types/session';
import { useSuiteStore } from '../useSuiteStore';
import { useTestCaseStore } from '../useTestCaseStore';

const mkSession = (id: string): RecordingSession => ({
  id, targetId: 't', targetLabel: 'Shop', origin: 'http://127.0.0.1:1', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: Number(id.replace(/\D/g, '')) || 1, stoppedAt: 2, segments: [], gaps: [],
});
const mkAction = (sessionId: string): ActionItem => ({
  id: `${sessionId}-a`, sessionId, step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok',
  outcome: { appeared: [{ role: 'alert', text: 'Done' }], disappeared: [] },
});
const mkRun = (id: string): RecordingRunSnapshot => ({
  id, targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', startedAt: Number(id.replace(/\D/g, '')), stoppedAt: 2,
  session: mkSession(id), actions: [mkAction(id)], checkpoints: [], stepVitals: [],
});

async function submitFor(id: string, extraActions: ActionItem[] = []) {
  const store = useTestCaseStore.getState();
  await store.generate(mkSession(id), [mkAction(id), ...extraActions], []);
  await store.setChecked(id, 'author', true);
  expect(await useTestCaseStore.getState().submit(id, 'Sam')).toBe(true);
  await useTestCaseStore.getState().setChecked(id, 'reviewer', true);
}

describe('authorizing copies the recording into the test case', () => {
  beforeEach(async () => {
    await db.open();
    await clearAllDatabases();
    useTestCaseStore.getState().reset();
  });

  it('keeps the suite runnable after more than 25 newer recordings', async () => {
    await saveSessionRunSnapshot(mkRun('run1'));
    await submitFor('run1');
    expect(await useTestCaseStore.getState().decide('run1', 'Rita', 'approved', '')).toBe(true);
    for (let i = 2; i < 40; i += 1) await saveSessionRunSnapshot(mkRun(`run${i}`));
    expect(await db.sessionRuns.get('run1')).toBeUndefined();

    const stored = await db.testCases.get('run1');
    expect(stored?.recording?.actions).toHaveLength(1);
    expect(stored?.recording?.session.id).toBe('run1');
    // Authorizing does not put a test case in a suite; a person chooses it, and it stays runnable.
    await useSuiteStore.getState().load();
    expect(useSuiteStore.getState().suite?.items ?? []).toHaveLength(0);
    await useSuiteStore.getState().addCases(['run1']);
    expect(useSuiteStore.getState().suite?.items.map((i) => i.testCaseId)).toEqual(['run1']);
    expect((await db.suites.toArray())[0]?.items).toHaveLength(1);
  });

  it('prefers the live recording passed by the panel over the saved history', async () => {
    await submitFor('live1');
    const live = { session: mkSession('live1'), actions: [mkAction('live1'), { ...mkAction('live1'), id: 'x', step: 2 }], checkpoints: [] };
    await useTestCaseStore.getState().decide('live1', 'Rita', 'approved', '', live);
    expect((await db.testCases.get('live1'))?.recording?.actions).toHaveLength(2);
  });

  it('stores no recording on rejection and does not add it to the suite', async () => {
    await submitFor('r1');
    await useTestCaseStore.getState().decide('r1', 'Rita', 'rejected', 'wrong');
    expect((await db.testCases.get('r1'))?.recording).toBeUndefined();
    expect(useSuiteStore.getState().suite?.items ?? []).toHaveLength(0);
  });

  it('drops a deleted test case from the suite', async () => {
    await saveSessionRunSnapshot(mkRun('run7'));
    await submitFor('run7');
    await useTestCaseStore.getState().decide('run7', 'Rita', 'approved', '');
    await useSuiteStore.getState().load();
    await useSuiteStore.getState().addCases(['run7']);
    expect(useSuiteStore.getState().suite?.items).toHaveLength(1);
    await useTestCaseStore.getState().remove('run7');
    expect(useSuiteStore.getState().suite?.items).toHaveLength(0);
  });
});

describe('database migration to version 6', () => {
  it('backfills the recording of an already authorized test case from the run history', async () => {
    db.close();
    await Dexie.delete('bhramastra_panel_db');
    const old = new Dexie('bhramastra_panel_db');
    old.version(5).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
      scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
      vitalsEvents: 'id, sessionId, timestamp',
      sessionRuns: 'id, targetId, startedAt, stoppedAt',
      testCases: 'id, sessionId, status, generatedAt',
    });
    const base = generateTestCase(mkSession('old1'), [mkAction('old1')], []);
    await old.table('sessionRuns').put(mkRun('old1'));
    await old.table('testCases').bulkPut([
      { ...base, status: 'approved', reviewer: 'Rita' },
      { ...generateTestCase(mkSession('gone'), [mkAction('gone')], []), status: 'approved', reviewer: 'Rita' },
      { ...generateTestCase(mkSession('draft1'), [mkAction('draft1')], []) },
    ]);
    old.close();

    await db.open();
    expect((await db.testCases.get('old1'))?.recording?.actions).toHaveLength(1);
    expect((await db.testCases.get('old1'))?.recording?.session).not.toHaveProperty('vitalsEvents');
    expect((await db.testCases.get('gone'))?.recording).toBeUndefined();
    expect((await db.testCases.get('draft1'))?.recording).toBeUndefined();
    expect(await db.suites.count()).toBe(0);
    expect(await db.regressionRuns.count()).toBe(0);
  });
});
