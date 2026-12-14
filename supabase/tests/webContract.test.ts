// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blockAdapter } from '../../src/backend/blockSync';
import { recordAdapters } from '../../src/backend/recordSync';
import { settingsAdapters, shareScan } from '../../src/backend/settingsSync';
import { setShareTarget } from '../../src/backend/shareTarget';
import { createSyncEngine, type SyncEngine } from '../../src/backend/sync';
import { testCaseAdapter } from '../../src/backend/testCaseSync';
import { SCAN_SCHEMA_VERSION, type ScanRun } from '../../src/scan/contracts';
import { db as local } from '../../src/storage/db';
import { useSuiteStore } from '../../src/store/useSuiteStore';
import { useTestCaseStore } from '../../src/store/useTestCaseStore';
import { generateTestCase } from '../../src/testcase/generate';
import type { ActionItem, RecordingSession } from '../../src/types/session';
import { createSupabaseServices } from '../../web/src/infrastructure/supabase';
import type { TestUser } from './db';
import { pgliteClient } from './pgliteClient';
import { teamDb } from './team';

// Sharing a draft calls the database directly, not through the sync engine.
const shared = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('../../src/backend/syncClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/backend/syncClient')>()),
  supabaseSyncClient: () => shared.client,
}));

/**
 * Extension to web app, end to end: the extension's own stores and sync engine send, and the web app's own
 * repositories read, both against the migrations. A renamed column or a changed shape on either side fails here.
 */

let t: Awaited<ReturnType<typeof teamDb>>;
let files: Map<string, Blob>;
let engine: SyncEngine;

/** Just enough of supabase-js for the web app's repositories, against PGlite, as one signed-in person. */
function webClient(user: TestUser): SupabaseClient {
  const plain = (row: unknown) =>
    Object.fromEntries(Object.entries(row as Record<string, unknown>).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
  const answer = async <T>(work: () => Promise<T>) => {
    try {
      return { data: await work(), error: null };
    } catch (err) {
      return { data: null, error: err as { message: string; code?: string } };
    }
  };
  const ONE_ROW = new Set(['save_test_case_draft', 'edit_approved_test_case', 'submit_web_test_case', 'review_test_case']);

  function from(table: string) {
    const where: string[] = [];
    const values: unknown[] = [];
    let columns = '*';
    let tail = '';
    let single = false;
    const query = {
      select(c: string) { columns = c; return query; },
      eq(c: string, v: unknown) { values.push(v); where.push(`${c} = $${values.length}`); return query; },
      is(c: string, v: null) { where.push(`${c} is ${v}`); return query; },
      order(c: string, o: { ascending: boolean }) { tail += ` order by ${c} ${o.ascending ? 'asc' : 'desc'}`; return query; },
      limit(n: number) { tail += ` limit ${n}`; return query; },
      single() { single = true; return query; },
      then<R>(done: (r: unknown) => R) {
        return answer(async () => {
          const sql = `select ${columns} from public.${table}${where.length ? ` where ${where.join(' and ')}` : ''}${tail}`;
          const rows = (await t.db.as(user, sql, values)).map(plain);
          return single ? rows[0] : rows;
        }).then(done);
      },
    };
    return query;
  }

  return {
    from,
    rpc: (fn: string, args: Record<string, unknown> = {}) =>
      answer(async () => {
        const names = Object.keys(args);
        const sql = `select * from public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})`;
        const rows = (await t.db.as(user, sql, names.map((n) => args[n]))).map(plain);
        return ONE_ROW.has(fn) ? rows[0] : rows;
      }),
    storage: {
      from: () => ({
        download: (path: string) =>
          answer(async () => {
            const found = await t.db.as(user, "select 1 from storage.objects where bucket_id = 'workspace' and name = $1", [path]);
            if (!found.length || !files.get(path)) throw new Error('Object not found');
            return files.get(path)!;
          }),
      }),
    },
  } as unknown as SupabaseClient;
}

const web = (user: TestUser) =>
  createSupabaseServices(() => webClient(user), { configured: true, region: null, extensionUrl: null, ciSuitesUrl: null });

const session = {
  id: 'rec-1', targetId: 't', targetLabel: 'Shop', origin: 'shop.test', baseUrl: 'https://shop.test', entryRoute: '/login',
  status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as unknown as RecordingSession;
const actions = [
  { id: 'a1', sessionId: 'rec-1', step: 1, kind: 'input', elementType: 'email', label: 'textbox "Email"', inputValue: 'asha.rao@acme.in', timestamp: 1, selector: '#email', durationMs: 0, result: 'Typed' },
  { id: 'a2', sessionId: 'rec-1', step: 2, kind: 'click', label: 'button "Sign in"', timestamp: 2, selector: '#go', durationMs: 0, result: 'ok' },
] as ActionItem[];
const recording = { session, actions, checkpoints: [] };

async function draft() {
  const tc = generateTestCase(session, actions, []);
  const block = { id: 'blk-1', name: 'Open the shop', steps: tc.steps.slice(0, 1), recording, createdAt: 1, updatedAt: 2 };
  await local.blocks.put(block);
  await local.testCases.put({
    ...tc,
    objective: 'A person signs in',
    preconditions: 'An account exists',
    authorChecked: true,
    steps: [...tc.steps.map((s) => ({ ...s, expected: s.expected || 'It works' })), { ...tc.steps[0]!, id: 'uses-block', blockId: 'blk-1' }],
    dataSets: [{ id: 'row-1', name: 'Valid user', enabled: true, values: {} }],
  });
  await useTestCaseStore.getState().loadAll();
  return tc;
}

const sync = () => engine.sync(t.ws);

beforeEach(async () => {
  t = await teamDb();
  files = new Map();
  await local.open();
  await Promise.all([local.testCases, local.outbox, local.syncCursors, local.suites, local.regressionRuns, local.blocks, local.sessionRuns].map((table) => table.clear()));
  const client = pgliteClient(t.db, t.asha, files);
  shared.client = client;
  engine = createSyncEngine({
    client,
    adapters: [
      testCaseAdapter({ afterApply: () => useTestCaseStore.getState().loadAll(), onRejected: (_id, _op, message) => { throw new Error(message); } }),
      ...recordAdapters({ afterApply: () => useSuiteStore.getState().load() }),
      blockAdapter({ afterApply: async () => {} }),
      ...settingsAdapters(async () => {}),
    ],
  });
  setShareTarget(
    { workspaceId: t.ws, workspaceName: 'Acme QA', userId: t.asha.id, userName: 'Asha Rao', role: 'tester', allowSelfApproval: false, approvalsRequired: 1, attachRecording: true },
    (entry) => engine.enqueue({ ...entry, workspaceId: entry.workspaceId ?? t.ws }),
  );
  useSuiteStore.getState().reset();
  await useTestCaseStore.getState().loadAll();
}, 30_000);

describe('a shared draft, between the extension and the web editor', () => {
  it('shows on the web with its blocks, and web edits come back to the extension', async () => {
    const tc = await draft();
    expect(await useTestCaseStore.getState().shareDraft(tc.id, recording)).toBe(true);
    await sync();

    const testCases = web(t.kiran).testCases;
    expect(await testCases.list(t.ws)).toMatchObject([{ id: tc.id, status: 'draft', author: 'Asha Rao', stepCount: 3 }]);
    const shared = (await testCases.get(t.ws, tc.id))!;
    expect(shared).toMatchObject({ objective: 'A person signs in', preconditions: 'An account exists', hasRecording: true, dataSets: [{ name: 'Valid user' }] });
    expect(JSON.stringify(shared)).not.toContain('asha.rao@acme.in');
    expect(await testCases.blocks(t.ws)).toMatchObject([{ id: 'blk-1', name: 'Open the shop' }]);

    await web(t.kiran).testCases.saveDraft(
      t.ws, tc.id, { title: 'Edited on the web', objective: shared.objective!, preconditions: shared.preconditions!, steps: shared.steps }, shared.revision!,
    );
    await sync();
    expect(useTestCaseStore.getState().testCases[0]).toMatchObject({ title: 'Edited on the web', status: 'draft' });
  });
});

describe('a submitted test case', () => {
  it('waits for review on the web, and a web approval reaches the extension', async () => {
    await local.sessionRuns.put({
      id: 'rec-1', session, actions, checkpoints: [],
      stepVitals: [{ stepId: 's1', stepOrder: 1, pageUrl: 'https://shop.test/login', pagePathname: '/login', lcp: { name: 'LCP', value: 1800, rating: 'good' } }],
    } as never);
    const tc = await draft();
    expect(await useTestCaseStore.getState().submit(tc.id, '', recording)).toBe(true);
    await sync();
    expect(await local.outbox.count()).toBe(0);

    const reviewer = web(t.kiran);
    expect(await reviewer.testCases.waitingForReview(t.ws)).toMatchObject([{ id: tc.id, author: 'Asha Rao' }]);
    expect(await web(t.ravi).reports.teamMetrics(t.ws)).toMatchObject([{ page: '/login', metric: 'LCP', p75: 1800, samples: 1 }]);

    const submitted = (await reviewer.testCases.get(t.ws, tc.id))!;
    await reviewer.testCases.review(t.ws, tc.id, 'approve', null, submitted.revision!);
    await sync();
    expect(useTestCaseStore.getState().testCases[0]).toMatchObject({ status: 'approved', reviewer: 'Kiran Shah' });
    expect((await reviewer.testCases.get(t.ws, tc.id))!.publishedSnapshot).toMatchObject({ data_sets: [{ name: 'Valid user' }] });
  });
});

describe('what else the extension shares', () => {
  it('runs, scans and the activity log are readable on the web', async () => {
    const suiteId = await useSuiteStore.getState().create('Checkout');
    await useSuiteStore.getState().saveRun({
      id: 'run-1', suiteId: suiteId!, startedAt: Date.now(), durationMs: 900, baseUrl: 'https://shop.test', outcome: 'completed',
      summary: { total: 1, passed: 0, failed: 1, flaky: 0, skipped: 0 },
      results: [{ testCaseId: 'tc-1', title: 'Refund', status: 'failed', attempts: 1, durationMs: 500, error: 'Button missing', artifacts: [] }],
    });
    const scan: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION, runId: 'scan-1', requestId: 'r', windowId: 1, tabId: 1, mode: 'quick',
      sanitizedTarget: 'https://shop.test/', origin: 'https://shop.test', domainProfileId: 'generic', domainProfileVersion: '1.0.0',
      status: 'completed', sequence: 1, startedAt: 1, updatedAt: 2, deadlineAt: 3, finishedAt: 2,
      progress: { attemptedPages: 1, maxPages: 1, probedLinks: 0, maxLinkProbes: 0, currentCheck: 'Done' }, pages: [], coverageEvents: [],
    };
    await shareScan(scan);
    await sync();
    expect(await local.outbox.count()).toBe(0);

    const owner = web(t.ravi);
    expect(await owner.workspaces.mine()).toMatchObject([{ id: t.ws, name: 'Acme QA', role: 'owner' }]);
    expect((await owner.members.list(t.ws)).map((p) => p.name)).toContain('Asha Rao');
    expect(await owner.reports.runs(t.ws)).toMatchObject([
      { suite: 'Checkout', passed: 0, failed: 1, ranBy: t.asha.id, failures: [{ title: 'Refund', error: 'Button missing' }] },
    ]);
    const [shared] = await owner.reports.scans(t.ws);
    expect(shared).toMatchObject({ origin: 'https://shop.test', mode: 'quick', sharedBy: t.asha.id });
    expect(await owner.reports.fileText(shared!.htmlPath!)).toContain('<html');
    expect((await owner.workspaces.activity(t.ws)).length).toBeGreaterThan(0);
    expect(await owner.workspaces.settings(t.ws)).toMatchObject({ approvals_required: 1 });
  });
});
