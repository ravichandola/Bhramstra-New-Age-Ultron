// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { settingsAdapters, shareScan } from '../../src/backend/settingsSync';
import { setShareTarget } from '../../src/backend/shareTarget';
import { createSyncEngine, type SyncEngine } from '../../src/backend/sync';
import { SCAN_SCHEMA_VERSION, type ScanRun } from '../../src/scan/contracts';
import { db as local } from '../../src/storage/db';
import { useSessionStore } from '../../src/store/useSessionStore';
import type { TestUser } from './db';
import { pgliteClient } from './pgliteClient';
import { teamDb } from './team';

/** Shared environments, page labels and scans between two computers, with the extension's store and sync engine against PGlite. */

let t: Awaited<ReturnType<typeof teamDb>>;
const files = new Map<string, Blob>();
const TABLES = ['sharedSettings', 'outbox', 'syncCursors'] as const;
const BASE = [{ id: 'staging', label: 'Staging', origin: 'https://staging.acme.test', entryRoute: '/' }];

interface Computer {
  user: TestUser;
  name: string;
  saved: Record<string, unknown[]>;
  /** What this computer keeps for itself (its own environments and pages). */
  local: { targets: typeof BASE; pages: string[] };
  client: ReturnType<typeof pgliteClient>;
  engine: SyncEngine;
}
let current: Computer | null = null;

function computer(user: TestUser, name: string): Computer {
  const client = pgliteClient(t.db, user, files);
  const engine = createSyncEngine({ client, adapters: settingsAdapters(() => useSessionStore.getState().refreshShared()) });
  return { user, name, client, engine, saved: {}, local: { targets: [...BASE], pages: [] } };
}

async function use(next: Computer) {
  if (current) {
    for (const name of TABLES) current.saved[name] = await local.table(name).toArray();
    const s = useSessionStore.getState();
    current.local = { targets: s.targets.filter((x) => !s.sharedTargetIds.includes(x.id)), pages: s.pages.filter((p) => !s.sharedPageNames.includes(p)) };
  }
  for (const name of TABLES) {
    await local.table(name).clear();
    await local.table(name).bulkPut((next.saved[name] ?? []) as never[]);
  }
  current = next;
  setShareTarget(
    { workspaceId: t.ws, workspaceName: 'Acme QA', userId: next.user.id, userName: next.name, role: 'tester', allowSelfApproval: false, approvalsRequired: 1, attachRecording: true },
    (entry) => next.engine.enqueue({ ...entry, workspaceId: entry.workspaceId ?? t.ws }),
  );
  useSessionStore.setState({
    targets: next.local.targets,
    customTargetIds: [],
    sharedTargetIds: [],
    pages: next.local.pages,
    sharedPageNames: [],
    selectedTargetId: null,
    currentPageName: null,
    session: null,
  });
  await useSessionStore.getState().refreshShared();
}
const sync = () => current!.engine.sync(t.ws);

function scan(overrides: Partial<ScanRun> = {}): ScanRun {
  return {
    schemaVersion: SCAN_SCHEMA_VERSION,
    runId: 'scan-1',
    requestId: 'req-1',
    windowId: 1,
    tabId: 1,
    mode: 'quick',
    sanitizedTarget: 'https://shop.acme.test/',
    origin: 'https://shop.acme.test',
    domainProfileId: 'generic',
    domainProfileVersion: '1.0.0',
    status: 'completed',
    sequence: 3,
    startedAt: Date.UTC(2026, 11, 9, 10),
    updatedAt: Date.UTC(2026, 11, 9, 10, 1),
    deadlineAt: Date.UTC(2026, 11, 9, 10, 2),
    finishedAt: Date.UTC(2026, 11, 9, 10, 1),
    progress: { attemptedPages: 1, maxPages: 1, probedLinks: 0, maxLinkProbes: 0, currentCheck: 'Done' },
    pages: [],
    coverageEvents: [],
    ...overrides,
  };
}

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

describe('environments and pages shared per workspace', () => {
  it('a teammate sees an added environment and page, and both disappear for everyone when removed', async () => {
    const env = await useSessionStore.getState().addCustomEnvironment('UAT');
    await useSessionStore.getState().addPage('Checkout');
    expect(useSessionStore.getState().sharedTargetIds).toEqual([env!.id]);
    await sync();
    expect(await local.outbox.count()).toBe(0);
    const row = await t.db.as(t.kiran, `select label, created_by from public.environments where workspace_id = $1`, [t.ws]);
    expect(row).toEqual([{ label: 'UAT', created_by: t.asha.id }]);

    await use(kiran);
    await sync();
    let s = useSessionStore.getState();
    expect(s.targets.map((x) => x.label)).toEqual(['Staging', 'UAT']);
    expect(s.customTargetIds).toContain(env!.id);
    expect(s.pages).toEqual(['Checkout']);

    await useSessionStore.getState().deleteEnvironment(env!.id);
    await useSessionStore.getState().deletePage('Checkout');
    await sync();

    await use(asha);
    await sync();
    s = useSessionStore.getState();
    expect(s.targets.map((x) => x.label)).toEqual(['Staging']);
    expect(s.pages).toEqual([]);
    expect(await local.sharedSettings.count()).toBe(0);
  });

  it('a page label differing only in case is one label', async () => {
    await useSessionStore.getState().addPage('Checkout');
    await sync();
    await use(kiran);
    await sync();
    await useSessionStore.getState().addPage('checkout');
    expect(useSessionStore.getState().pages).toEqual(['Checkout']);
  });

  it('without a workspace, environments stay on this computer', async () => {
    setShareTarget(null, null);
    await useSessionStore.getState().refreshShared();
    await useSessionStore.getState().addCustomEnvironment('Local only');
    expect(useSessionStore.getState().sharedTargetIds).toEqual([]);
    expect(await local.outbox.count()).toBe(0);
  });
});

describe('a finished scan is shared with its report', () => {
  it('uploads the JSON and HTML report and a summary row the team can read', async () => {
    expect(await shareScan(scan())).toBe(true);
    await sync();
    expect(await local.outbox.count()).toBe(0);
    expect([...files.keys()].sort()).toEqual([`${t.ws}/scans/scan-1.html`, `${t.ws}/scans/scan-1.json`]);
    expect(await files.get(`${t.ws}/scans/scan-1.html`)!.text()).toContain('<html');

    const rows = await t.db.as(t.kiran, `select origin, status, created_by from public.scan_reports where workspace_id = $1`, [t.ws]);
    expect(rows).toEqual([{ origin: 'https://shop.acme.test', status: 'completed', created_by: t.asha.id }]);

    const seen = await kiran.client.changes('scan_reports', t.ws, null, 10);
    expect(seen).toHaveLength(1);
  });

  it('nothing is shared when no workspace is open', async () => {
    setShareTarget(null, null);
    expect(await shareScan(scan())).toBe(false);
  });
});
