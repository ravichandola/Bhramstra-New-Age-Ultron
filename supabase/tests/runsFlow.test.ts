// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { recordAdapters } from '../../src/backend/recordSync';
import { setShareTarget } from '../../src/backend/shareTarget';
import { createSyncEngine, type SyncEngine } from '../../src/backend/sync';
import type { RegressionRun } from '../../src/regression/types';
import { db as local } from '../../src/storage/db';
import { useManualStore } from '../../src/store/useManualStore';
import { useSuiteStore } from '../../src/store/useSuiteStore';
import type { TestUser } from './db';
import { pgliteClient } from './pgliteClient';
import { teamDb } from './team';

/** Suites and runs between two computers, with the extension's stores and sync engine against PGlite. */

let t: Awaited<ReturnType<typeof teamDb>>;
const files = new Map<string, Blob>();
const TABLES = ['suites', 'manualSuites', 'manualRuns', 'regressionRuns', 'outbox', 'syncCursors'] as const;

interface Computer {
  user: TestUser;
  name: string;
  saved: Record<string, unknown[]>;
  client: ReturnType<typeof pgliteClient>;
  engine: SyncEngine;
  /** Screenshots in this computer's companion. */
  companion: Map<string, Blob>;
}
let current: Computer | null = null;

function computer(user: TestUser, name: string): Computer {
  const client = pgliteClient(t.db, user, files);
  const companion = new Map<string, Blob>();
  const engine = createSyncEngine({
    client,
    adapters: recordAdapters({
      afterApply: async () => {
        await Promise.all([useSuiteStore.getState().load(), useManualStore.getState().load()]);
      },
      fetchArtifact: async (runId, path) => companion.get(`${runId}/${path}`) ?? null,
    }),
  });
  return { user, name, client, engine, companion, saved: {} };
}

async function use(next: Computer) {
  if (current) for (const name of TABLES) current.saved[name] = await local.table(name).toArray();
  for (const name of TABLES) {
    await local.table(name).clear();
    await local.table(name).bulkPut((next.saved[name] ?? []) as never[]);
  }
  current = next;
  setShareTarget(
    { workspaceId: t.ws, workspaceName: 'Acme QA', userId: next.user.id, userName: next.name, role: 'tester', allowSelfApproval: false, approvalsRequired: 1, attachRecording: true },
    (entry) => next.engine.enqueue({ ...entry, workspaceId: entry.workspaceId ?? t.ws }),
  );
  useSuiteStore.getState().reset();
  useManualStore.getState().reset();
  await useSuiteStore.getState().load();
  await useManualStore.getState().load();
}
const sync = () => current!.engine.sync(t.ws);

let asha: Computer;
let kiran: Computer;

beforeEach(async () => {
  t = await teamDb();
  files.clear();
  current = null;
  await local.open();
  asha = computer(t.asha, 'Asha Rao');
  kiran = computer(t.kiran, 'Kiran Shah');
  await use(asha);
}, 30_000);

describe('a teammate opens a run and its screenshots', () => {
  it('shares the suite and the run; only failure screenshots go to the bucket', async () => {
    const suiteId = await useSuiteStore.getState().create('Checkout');
    await useSuiteStore.getState().addCases(['tc-1', 'tc-2']);
    await useSuiteStore.getState().setAuthProfile('asha-login');
    asha.companion.set('run-1/tc-2/shot.png', new Blob(['png-bytes'], { type: 'image/png' }));
    const run: RegressionRun = {
      id: 'run-1', suiteId: suiteId!, startedAt: Date.now(), durationMs: 900, baseUrl: 'https://shop.test?token=abcdef123456', outcome: 'completed',
      summary: { total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 },
      results: [
        { testCaseId: 'tc-1', title: 'Pay', status: 'passed', attempts: 1, durationMs: 400, artifacts: [] },
        {
          testCaseId: 'tc-2', title: 'Refund', status: 'failed', attempts: 2, durationMs: 500, error: 'Expected asha.rao@acme.in to be visible',
          artifacts: [
            { kind: 'screenshot', path: 'tc-2/shot.png', attempt: 0 },
            { kind: 'trace', path: 'tc-2/trace.zip', attempt: 0 },
            { kind: 'video', path: 'tc-2/video.webm', attempt: 0 },
          ],
        },
      ],
    };
    await useSuiteStore.getState().saveRun(run);
    await sync();
    expect(await local.outbox.count()).toBe(0);
    expect([...files.keys()]).toEqual([`${t.ws}/runs/run-1/0-shot.png`]);

    await use(kiran);
    await sync();
    const suites = useSuiteStore.getState().suites;
    const shared = suites.find((s) => s.id === suiteId)!;
    expect(shared).toMatchObject({ name: 'Checkout', workspaceId: t.ws });
    expect(shared.items.map((i) => i.testCaseId)).toEqual(['tc-1', 'tc-2']);
    expect(shared.authProfile).toBeUndefined(); // Asha's saved login stays in her companion.

    const [teammateRun] = useSuiteStore.getState().runs;
    expect(teammateRun).toMatchObject({ id: 'run-1', outcome: 'completed', summary: { failed: 1 } });
    const failed = teammateRun!.results.find((r) => r.testCaseId === 'tc-2')!;
    expect(failed.error).toBe('Expected [email] to be visible');
    expect(failed.artifacts).toEqual([{ kind: 'screenshot', path: 'tc-2/shot.png', attempt: 0, remotePath: `${t.ws}/runs/run-1/0-shot.png` }]);
    expect(await (await kiran.client.download(failed.artifacts[0]!.remotePath!)).text()).toBe('png-bytes');
    expect(teammateRun!.baseUrl).not.toContain('abcdef123456');
  });

  it('a manual run records the signed-in tester, and a deleted suite disappears for everyone', async () => {
    const id = await useManualStore.getState().create('Smoke');
    await useManualStore.getState().addCases(['tc-1']);
    useManualStore.getState().setTester('typed name');
    await useManualStore.getState().start([{ id: 'tc-1', title: 'Pay', status: 'approved' } as never]);
    await useManualStore.getState().mark('tc-1', 'passed');
    await useManualStore.getState().finish();
    await sync();

    await use(kiran);
    await sync();
    expect(useManualStore.getState().suites.map((s) => s.name)).toEqual(['Smoke']);
    expect(useManualStore.getState().runs[0]).toMatchObject({ suiteName: 'Smoke', tester: 'Asha Rao' });

    await useManualStore.getState().removeSuite(id!);
    await sync();
    await use(asha);
    await sync();
    expect(useManualStore.getState().suites).toEqual([]);
  });

  it('a suite made before signing in stays on this computer until it is changed', async () => {
    setShareTarget(null, null);
    await useSuiteStore.getState().create('Private');
    await use(asha);
    await sync();
    expect(await t.db.as(t.kiran, 'select * from public.suites')).toEqual([]);
    await useSuiteStore.getState().rename('Now shared');
    await sync();
    expect(await t.db.as(t.kiran, 'select name from public.suites')).toEqual([{ name: 'Now shared' }]);
  });
});
