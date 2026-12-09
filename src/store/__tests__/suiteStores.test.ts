import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllDatabases, db } from '../../storage/db';
import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { inProgressRun, useManualStore } from '../useManualStore';
import { useSuiteStore } from '../useSuiteStore';

const session = { id: 's', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;
const action = { id: 'a', sessionId: 's', step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok' } as ActionItem;
const tc = (id: string, over: Partial<TestCase> = {}): TestCase => ({
  ...generateTestCase({ ...session, id }, [{ ...action, sessionId: id }], []),
  status: 'approved', reviewer: 'Rita', decidedAt: 10, recording: snapshotRecording({ ...session, id }, [action], []), ...over,
});

beforeEach(async () => {
  await db.open();
  await clearAllDatabases();
  localStorage.clear();
  useSuiteStore.getState().reset();
  useManualStore.getState().reset();
});

describe('automation suites', () => {
  it('starts with one empty suite and adds nothing by itself', async () => {
    await useSuiteStore.getState().load();
    await useSuiteStore.getState().sync([tc('a'), tc('b')]);
    expect(useSuiteStore.getState().suites).toHaveLength(1);
    expect(useSuiteStore.getState().suite?.items).toEqual([]);
  });

  it('makes, opens, renames and deletes suites, and remembers the open one', async () => {
    const s = useSuiteStore.getState();
    await s.load();
    const first = useSuiteStore.getState().suite!.id;
    const id = await useSuiteStore.getState().create('  Checkout   ');
    expect(id).toMatch(/^suite-/);
    expect(useSuiteStore.getState().suite?.name).toBe('Checkout');
    await useSuiteStore.getState().addCases(['a', 'b']);
    expect(useSuiteStore.getState().suite?.items.map((i) => i.testCaseId)).toEqual(['a', 'b']);
    // The other suite is untouched.
    useSuiteStore.getState().select(first);
    expect(useSuiteStore.getState().suite?.items).toEqual([]);

    useSuiteStore.getState().select(id!);
    await useSuiteStore.getState().rename('Checkout v2');
    await useSuiteStore.getState().removeCase('a');
    expect((await db.suites.get(id!))).toMatchObject({ name: 'Checkout v2' });
    expect((await db.suites.get(id!))?.items.map((i) => i.testCaseId)).toEqual(['b']);

    useSuiteStore.getState().reset();
    await useSuiteStore.getState().load();
    expect(useSuiteStore.getState().suite?.id).toBe(id);

    await useSuiteStore.getState().removeSuite(id!);
    expect(useSuiteStore.getState().suites.map((x) => x.id)).toEqual([first]);
    expect(useSuiteStore.getState().suite?.id).toBe(first);
    expect(await db.suites.get(id!)).toBeUndefined();
    await useSuiteStore.getState().removeSuite(first);
    expect(useSuiteStore.getState().suites).toHaveLength(1);
  });

  it('refuses an empty name', async () => {
    await useSuiteStore.getState().load();
    expect(await useSuiteStore.getState().create('   ')).toBeNull();
    expect(useSuiteStore.getState().error).toBe('Give the suite a name.');
    expect(useSuiteStore.getState().suites).toHaveLength(1);
  });

  it('sync drops a test case from every suite, not just the open one', async () => {
    await useSuiteStore.getState().load();
    await useSuiteStore.getState().addCases(['a', 'b']);
    const first = useSuiteStore.getState().suite!.id;
    await useSuiteStore.getState().create('Other');
    await useSuiteStore.getState().addCases(['a']);
    await useSuiteStore.getState().sync([tc('b')]);
    expect(useSuiteStore.getState().suite?.items).toEqual([]);
    expect(useSuiteStore.getState().suites.find((x) => x.id === first)?.items.map((i) => i.testCaseId)).toEqual(['b']);
    expect(useSuiteStore.getState().suite?.name).toBe('Other');
  });

  it('keeps the newest ten runs of each suite', async () => {
    await useSuiteStore.getState().load();
    const base = { baseUrl: '', durationMs: 1, outcome: 'completed' as const, summary: { total: 0, passed: 0, failed: 0, flaky: 0, skipped: 0 }, results: [] };
    for (let i = 0; i < 12; i += 1) await useSuiteStore.getState().saveRun({ ...base, id: `a${i}`, suiteId: 'one', startedAt: i });
    await useSuiteStore.getState().saveRun({ ...base, id: 'b0', suiteId: 'two', startedAt: 0 });
    const runs = useSuiteStore.getState().runs;
    expect(runs.filter((r) => r.suiteId === 'one')).toHaveLength(10);
    expect(runs.filter((r) => r.suiteId === 'two')).toHaveLength(1);
    expect(await db.regressionRuns.count()).toBe(11);
  });
});

describe('manual suites store', () => {
  it('saves suites and a run in progress, so reopening the panel does not lose them', async () => {
    const m = useManualStore.getState();
    await m.load();
    expect(useManualStore.getState().suite).toBeNull();
    await useManualStore.getState().create('Smoke');
    await useManualStore.getState().addCases(['a', 'b']);
    useManualStore.getState().setTester('Rita');
    await useManualStore.getState().start([tc('a', { title: 'Login' }), tc('b', { title: 'Cart' })]);
    await useManualStore.getState().mark('a', 'passed');

    useManualStore.getState().reset();
    await useManualStore.getState().load();
    const run = inProgressRun(useManualStore.getState());
    expect(run).toMatchObject({ tester: 'Rita', suiteName: 'Smoke' });
    expect(run?.results.map((r) => r.status)).toEqual(['passed', 'pending']);
  });

  it('one run at a time per suite; finishing moves it to the past runs; discarding removes it', async () => {
    await useManualStore.getState().load();
    await useManualStore.getState().create('S');
    await useManualStore.getState().addCases(['a']);
    const cases = [tc('a')];
    await useManualStore.getState().start(cases);
    await useManualStore.getState().start(cases);
    expect(useManualStore.getState().runs).toHaveLength(1);
    await useManualStore.getState().mark('a', 'failed');
    await useManualStore.getState().note('a', 'Broken');
    await useManualStore.getState().finish();
    expect(inProgressRun(useManualStore.getState())).toBeUndefined();
    expect(useManualStore.getState().runs[0]).toMatchObject({ finishedAt: expect.any(Number) });
    expect(useManualStore.getState().runs[0]!.results[0]).toMatchObject({ status: 'failed', note: 'Broken' });

    await useManualStore.getState().start(cases);
    await useManualStore.getState().discard();
    expect(await db.manualRuns.count()).toBe(1);
  });

  it('will not start an empty suite, and deleting a suite deletes its runs', async () => {
    await useManualStore.getState().load();
    await useManualStore.getState().create('S');
    await useManualStore.getState().start([tc('a')]);
    expect(useManualStore.getState().error).toBe('Add test cases to the suite first.');
    await useManualStore.getState().addCases(['a']);
    await useManualStore.getState().start([tc('a')]);
    const id = useManualStore.getState().suite!.id;
    await useManualStore.getState().removeSuite(id);
    expect(await db.manualSuites.count()).toBe(0);
    expect(await db.manualRuns.count()).toBe(0);
    expect(useManualStore.getState().suite).toBeNull();
  });

  it('prunes test cases that are no longer authorized', async () => {
    await useManualStore.getState().load();
    await useManualStore.getState().create('S');
    await useManualStore.getState().addCases(['a', 'b']);
    await useManualStore.getState().sync([tc('a'), tc('b', { status: 'rejected' })]);
    expect(useManualStore.getState().suite?.testCaseIds).toEqual(['a']);
  });
});
