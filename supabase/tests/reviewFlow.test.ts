// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget, type ShareTarget } from '../../src/backend/shareTarget';
import { createSyncEngine, type SyncEngine } from '../../src/backend/sync';
import { INLINE_RECORDING_LIMIT, testCaseAdapter } from '../../src/backend/testCaseSync';
import { db as local } from '../../src/storage/db';
import { useTestCaseStore } from '../../src/store/useTestCaseStore';
import { generateTestCase } from '../../src/testcase/generate';
import type { TestCase } from '../../src/testcase/types';
import type { ActionItem, RecordingSession } from '../../src/types/session';
import type { TestUser } from './db';
import { pgliteClient } from './pgliteClient';
import { teamDb } from './team';

/**
 * Two computers, one workspace: the extension's own store and sync engine against the migrations in PGlite.
 * Each "computer" has its own copy of the local tables; switching computers swaps them.
 */

let t: Awaited<ReturnType<typeof teamDb>>;
const files = new Map<string, Blob>();
const errors: string[] = [];

interface Computer {
  user: TestUser;
  role: ShareTarget['role'];
  name: string;
  tables: { testCases: TestCase[]; outbox: unknown[]; syncCursors: unknown[] };
  client: ReturnType<typeof pgliteClient>;
  engine: SyncEngine;
}
let current: Computer | null = null;

function computer(user: TestUser, name: string, role: ShareTarget['role']): Computer {
  const client = pgliteClient(t.db, user, files);
  const engine = createSyncEngine({
    client,
    adapters: [testCaseAdapter({
      afterApply: () => useTestCaseStore.getState().loadAll(),
      onRejected: (id, _op, message) => {
        errors.push(message);
        useTestCaseStore.setState({ error: { id, message } });
      },
    })],
    online: () => client.online,
  });
  return { user, role, name, client, engine, tables: { testCases: [], outbox: [], syncCursors: [] } };
}

/** Sits down at another computer: its local data, its account, its open workspace. */
async function use(next: Computer, rules: Partial<ShareTarget> = {}) {
  if (current) {
    current.tables = {
      testCases: await local.testCases.toArray(),
      outbox: await local.outbox.toArray(),
      syncCursors: await local.syncCursors.toArray(),
    };
  }
  await Promise.all([local.testCases.clear(), local.outbox.clear(), local.syncCursors.clear()]);
  await local.testCases.bulkPut(next.tables.testCases);
  await local.outbox.bulkPut(next.tables.outbox as never[]);
  await local.syncCursors.bulkPut(next.tables.syncCursors as never[]);
  current = next;
  setShareTarget(
    { workspaceId: t.ws, workspaceName: 'Acme QA', userId: next.user.id, userName: next.name, role: next.role, allowSelfApproval: false, approvalsRequired: 1, attachRecording: true, ...rules },
    (entry) => next.engine.enqueue({ ...entry, workspaceId: entry.workspaceId ?? t.ws }),
  );
  await useTestCaseStore.getState().loadAll();
}

const sync = () => current!.engine.sync(t.ws);
const store = () => useTestCaseStore.getState();
const find = (id = 'rec-1') => store().testCases.find((tc) => tc.id === id);

const session = {
  id: 'rec-1', targetId: 't', targetLabel: 'Shop', origin: 'shop.test', baseUrl: 'https://shop.test', entryRoute: '/login?token=abc123secret',
  status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as unknown as RecordingSession;
const actions = [
  { id: 'a1', sessionId: 'rec-1', step: 1, kind: 'input', elementType: 'email', label: 'textbox "Email"', inputValue: 'asha.rao@acme.in', timestamp: 1, selector: '#email', durationMs: 0, result: 'Typed asha.rao@acme.in' },
  { id: 'a2', sessionId: 'rec-1', step: 2, kind: 'input', elementType: 'password', label: 'textbox "Password"', inputValue: 'hunter2!', timestamp: 2, selector: '#pw', durationMs: 0, result: 'Typed' },
  { id: 'a3', sessionId: 'rec-1', step: 3, kind: 'click', label: 'button "Sign in"', timestamp: 3, selector: '#go', durationMs: 0, result: 'ok' },
] as ActionItem[];

async function draft(id = 'rec-1') {
  const tc = generateTestCase({ ...session, id }, actions.map((a) => ({ ...a, sessionId: id })), []);
  const ready: TestCase = { ...tc, authorChecked: true, steps: tc.steps.map((s) => ({ ...s, expected: s.expected || 'It works' })) };
  await local.testCases.put(ready);
  await store().loadAll();
  return ready;
}

let asha: Computer;
let kiran: Computer;
let meera: Computer;

beforeEach(async () => {
  t = await teamDb();
  files.clear();
  errors.length = 0;
  current = null;
  await local.open();
  asha = computer(t.asha, 'Asha Rao', 'tester');
  kiran = computer(t.kiran, 'Kiran Shah', 'reviewer');
  meera = computer(t.meera, 'Meera Iyer', 'admin');
  await use(asha);
}, 30_000);

describe('a tester submits on one computer and a reviewer decides on another', () => {
  it('authorizes, with real accounts on both sides', async () => {
    await draft();
    expect(await store().submit('rec-1', 'typed name is ignored', { session, actions, checkpoints: [] })).toBe(true);
    expect(find()).toMatchObject({ status: 'submitted', submittedBy: 'Asha Rao', workspaceId: t.ws, authorId: t.asha.id });
    await sync();
    expect(await local.outbox.count()).toBe(0);

    await use(kiran);
    await sync();
    const arrived = find()!;
    expect(arrived).toMatchObject({ status: 'submitted', submittedBy: 'Asha Rao', authorId: t.asha.id, round: 1 });
    // What left Asha's computer was redacted: the email became a test data variable, the password is hidden.
    const json = JSON.stringify(arrived);
    expect(json).not.toContain('asha.rao@acme.in');
    expect(json).not.toContain('hunter2');
    expect(json).not.toContain('abc123secret');
    expect(arrived.recording!.actions[0]!.inputValue).toBe('TEST_DATA.email');
    expect(arrived.recording!.session.testData![0]).toMatchObject({ name: 'email', defaultValue: '' });

    await store().setChecked('rec-1', 'reviewer', true);
    expect(await store().decide('rec-1', 'ignored', 'approved', '')).toBe(true);
    expect(find()!.pendingDecision).toBe('approved');
    await sync();
    expect(find()).toMatchObject({ status: 'approved', reviewer: 'Kiran Shah', reviewerId: t.kiran.id, pendingDecision: undefined });

    await use(asha);
    await sync();
    expect(find()).toMatchObject({ status: 'approved', reviewer: 'Kiran Shah' });
    // The author's own computer keeps its unredacted text.
    expect(find()!.recording!.actions[0]!.inputValue).toBe('asha.rao@acme.in');
  });

  it('sends back with a comment; the author fixes it and submits a second round', async () => {
    await draft();
    await store().submit('rec-1', '');
    await sync();
    await use(kiran);
    await sync();
    expect(await store().decide('rec-1', '', 'sent_back', '')).toBe(false);
    expect(store().error?.message).toMatch(/Say what needs fixing/);
    await store().decide('rec-1', '', 'sent_back', 'Step 3 should check the dashboard');
    await sync();
    expect(find()).toMatchObject({ status: 'draft', reviewComment: 'Step 3 should check the dashboard' });
    // Kiran cannot edit Asha's draft.
    await store().updateMeta('rec-1', { title: 'Mine now' });
    expect(store().error?.message).toBe('Only Asha Rao can change this test case.');

    await use(asha);
    await sync();
    expect(find()).toMatchObject({ status: 'draft', reviewer: 'Kiran Shah', reviewComment: 'Step 3 should check the dashboard' });
    await store().updateMeta('rec-1', { title: 'Sign in and see the dashboard' });
    await store().setChecked('rec-1', 'author', true);
    expect(await store().submit('rec-1', '')).toBe(true);
    await sync();

    await use(kiran);
    await sync();
    expect(find()).toMatchObject({ status: 'submitted', title: 'Sign in and see the dashboard', round: 2, reviewComment: undefined });
  });

  it('two approvals when the workspace asks for two', async () => {
    await t.rule('approvals_required', 2);
    await draft();
    await store().submit('rec-1', '');
    await sync();
    await use(kiran);
    await sync();
    await store().setChecked('rec-1', 'reviewer', true);
    await store().decide('rec-1', '', 'approved', '');
    await sync();
    expect(find()).toMatchObject({ status: 'submitted', approvalsNeeded: 2 });
    expect(find()!.approvals!.map((a) => a.name)).toEqual(['Kiran Shah']);

    await use(meera);
    await sync();
    await store().setChecked('rec-1', 'reviewer', true);
    await store().decide('rec-1', '', 'approved', '');
    await sync();
    expect(find()).toMatchObject({ status: 'approved', reviewer: 'Kiran Shah and Meera Iyer' });
  });
});

describe('rules on the computer and on the server', () => {
  it('a tester is stopped before anything is sent', async () => {
    await draft();
    await store().submit('rec-1', '');
    await sync();
    const tara = await t.db.addUser('Tara', 'tara@acme.in');
    await t.join(tara, 'tester');
    await use(computer(tara, 'Tara', 'tester'));
    await sync();
    expect(await store().decide('rec-1', '', 'approved', '')).toBe(false);
    expect(store().error?.message).toMatch(/Only reviewers, admins and the owner/);
    expect(await local.outbox.count()).toBe(0);
  });

  it('the author cannot authorize their own test case', async () => {
    await use(kiran);
    await draft();
    await store().submit('rec-1', '');
    await sync();
    await store().setChecked('rec-1', 'reviewer', true);
    expect(await store().decide('rec-1', '', 'approved', '')).toBe(false);
    expect(store().error?.message).toBe('You submitted this test case, so someone else must authorize it.');
  });

  it('when the computer’s check is out of date, the server refuses and the local copy is put back', async () => {
    await draft();
    await store().submit('rec-1', '');
    await sync();
    // This panel still thinks Asha is a reviewer; the workspace says tester.
    await use({ ...asha, role: 'reviewer' }, { allowSelfApproval: true });
    await sync();
    await store().setChecked('rec-1', 'reviewer', true);
    expect(await store().decide('rec-1', '', 'approved', '')).toBe(true);
    await sync();
    expect(errors).toEqual(['Only reviewers, admins and the owner can review test cases. Ask an admin to change your role.']);
    expect(find()).toMatchObject({ status: 'submitted', pendingDecision: undefined });
    expect(await local.outbox.count()).toBe(0);
  });
});

describe('offline, large recordings and deletes', () => {
  it('a decision made offline is kept and sent when the connection is back', async () => {
    await draft();
    await store().submit('rec-1', '');
    await sync();
    await use(kiran);
    await sync();
    kiran.client.online = false;
    await store().setChecked('rec-1', 'reviewer', true);
    await store().decide('rec-1', '', 'rejected', 'Not a real journey');
    await sync();
    expect(kiran.engine.status().phase).toBe('offline');
    expect(await local.outbox.count()).toBe(1);
    expect(find()!.pendingDecision).toBe('rejected');

    kiran.client.online = true;
    await sync();
    expect(find()).toMatchObject({ status: 'rejected', reviewComment: 'Not a real journey', pendingDecision: undefined });
  });

  it('a recording over 256 KB goes to the workspace bucket and the reviewer downloads it', async () => {
    await draft('rec-big');
    // A long journey: thousands of ordinary steps push the recording past the inline limit.
    const many = Array.from({ length: 2500 }, (_, i) => ({ ...actions[2]!, id: `c${i}`, sessionId: 'rec-big', step: i + 1, label: `button "Next page ${i}"`, selector: `#next-${i}` }));
    const big = { session: { ...session, id: 'rec-big' }, actions: many, checkpoints: [] };
    expect(JSON.stringify(big).length).toBeGreaterThan(INLINE_RECORDING_LIMIT);
    await store().submit('rec-big', '', big);
    await sync();
    expect([...files.keys()]).toEqual([`${t.ws}/test-cases/rec-big.json`]);
    const [row] = await t.db.as<{ recording: unknown; recording_path: string }>(t.kiran, 'select recording, recording_path from public.test_cases');
    expect(row).toEqual({ recording: null, recording_path: `${t.ws}/test-cases/rec-big.json` });

    await use(kiran);
    await sync();
    expect(find('rec-big')!.recording!.actions).toHaveLength(2500);
    expect(find('rec-big')!.recordingPath).toBeUndefined();
  });

  it('a test case of 2,000 steps submits: the database has no step cap', async () => {
    const tc = await draft('rec-long');
    const steps = Array.from({ length: 2000 }, (_, i) => ({ ...tc.steps[0]!, id: `st${i}`, step: i + 1, actionId: undefined, action: `Click Next ${i}`, expected: 'It works' }));
    await local.testCases.put({ ...tc, steps });
    await store().loadAll();
    expect(await store().submit('rec-long', '')).toBe(true);
    await sync();
    expect(errors).toEqual([]);
    await use(kiran);
    await sync();
    expect(find('rec-long')).toMatchObject({ status: 'submitted' });
    expect(find('rec-long')!.steps).toHaveLength(2000);
  });

  it('a delete reaches the other computers as a tombstone', async () => {
    await draft();
    await store().submit('rec-1', '');
    await sync();
    await use(kiran);
    await sync();
    expect(find()).toBeTruthy();

    await use(asha);
    await store().remove('rec-1');
    await sync();
    await use(kiran);
    await sync();
    expect(find()).toBeUndefined();
    expect(await local.testCases.get('rec-1')).toBeUndefined();
  });

  it('a refused delete brings the test case back', async () => {
    await draft();
    await store().submit('rec-1', '');
    await sync();
    await use(kiran);
    await sync();
    await store().remove('rec-1');
    await sync();
    expect(errors).toEqual(['Only the person who submitted this test case, an admin or the owner can delete it.']);
    expect(find()).toMatchObject({ status: 'submitted' });
  });

  it('withdrawing takes it out of review for everyone', async () => {
    await draft();
    await store().submit('rec-1', '');
    await sync();
    await store().reopen('rec-1');
    await sync();
    await use(kiran);
    await sync();
    expect(find()).toMatchObject({ status: 'draft' });
  });
});

describe('team metrics', () => {
  it('the Web Vitals measured while recording reach the team metrics, as page paths and numbers only', async () => {
    const sample = (name: string, value: number, rating: string) => ({ name, value, rating, navigationType: 'navigate', timestamp: 1 });
    await local.sessionRuns.put({
      id: 'rec-1', targetId: 't', targetLabel: 'Shop', origin: 'shop.test', entryRoute: '/', startedAt: 0, stoppedAt: 1,
      session, actions, checkpoints: [],
      stepVitals: [
        { stepId: 's1', stepOrder: 1, pageUrl: 'https://shop.test/orders/asha.rao@acme.in?token=abc123secret', pagePathname: '/orders/asha.rao@acme.in',
          navigationType: 'navigate', settleWindowMs: 0, lcp: sample('LCP', 1800, 'good'), cls: sample('CLS', 0.3, 'poor'), overallRating: 'poor', capturedAt: 1 },
      ],
    } as never);
    try {
      await draft();
      await store().submit('rec-1', '', { session, actions, checkpoints: [] });
      await sync();
      expect(await local.outbox.count()).toBe(0);
      const rows = await t.db.as<{ page: string; metric: string; p75: number }>(t.kiran, 'select page, metric, p75 from public.team_metrics($1)', [t.ws]);
      expect(rows).toEqual([
        { page: '/orders/[email]', metric: 'CLS', p75: 0.3 },
        { page: '/orders/[email]', metric: 'LCP', p75: 1800 },
      ]);
      expect(errors).toEqual([]);
    } finally {
      await local.sessionRuns.delete('rec-1');
    }
  });
});
