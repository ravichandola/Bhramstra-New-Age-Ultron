import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_SCHEMA_VERSION, type ScanRun } from '../../scan/contracts';
import { db } from '../../storage/db';
import { useScanStore } from '../useScanStore';
import { setSyncClientFactory, useSyncStore } from '../useSyncStore';

const run = (status: ScanRun['status']): ScanRun => ({
  schemaVersion: SCAN_SCHEMA_VERSION,
  runId: 'scan-7',
  requestId: 'req-7',
  windowId: 1,
  tabId: 1,
  mode: 'quick',
  sanitizedTarget: 'https://shop.acme.test/',
  origin: 'https://shop.acme.test',
  domainProfileId: 'generic',
  domainProfileVersion: '1.0.0',
  status,
  sequence: 1,
  startedAt: 1000,
  updatedAt: 1000,
  deadlineAt: 6000,
  finishedAt: status === 'running' ? null : 2000,
  progress: { attemptedPages: 1, maxPages: 1, probedLinks: 0, maxLinkProbes: 0, currentCheck: 'Done' },
  pages: [],
  coverageEvents: [],
});

const uploads: string[] = [];
const upserts: Array<{ table: string; rows: unknown[] }> = [];

beforeEach(async () => {
  uploads.length = 0;
  upserts.length = 0;
  await db.outbox.clear();
  await db.syncCursors.clear();
  setSyncClientFactory(() => ({
    rpc: vi.fn(async () => null),
    upsert: async (table, rows) => {
      upserts.push({ table, rows });
      return rows;
    },
    changes: async () => [],
    upload: async (path) => {
      uploads.push(path);
    },
    download: async () => new Blob([]),
  }));
  useScanStore.setState({ activeRun: null });
  await useSyncStore.getState().start({ workspaceId: 'w1', workspaceName: 'Acme QA', userId: 'u1', userName: 'Asha', role: 'tester' });
});
afterEach(() => useSyncStore.getState().stop());

describe('scans shared with the open workspace', () => {
  it('shares a scan when it finishes, with its report files', async () => {
    useScanStore.setState({ activeRun: run('running') });
    useScanStore.setState({ activeRun: run('completed') });
    await vi.waitFor(() => expect(upserts.find((u) => u.table === 'scan_reports')).toBeTruthy());
    expect(uploads).toEqual(['w1/scans/scan-7.json', 'w1/scans/scan-7.html']);
    expect(upserts.find((u) => u.table === 'scan_reports')!.rows[0]).toMatchObject({ workspace_id: 'w1', id: 'scan-7', status: 'completed', report_html_path: 'w1/scans/scan-7.html' });
  });

  it('does not share a failed or cancelled scan, or one that had already finished when the panel opened', async () => {
    useScanStore.setState({ activeRun: run('running') });
    useScanStore.setState({ activeRun: run('cancelled') });
    useScanStore.setState({ activeRun: run('completed') });
    useScanStore.setState({ activeRun: null });
    useScanStore.setState({ activeRun: run('completed') });
    await new Promise((r) => setTimeout(r, 20));
    expect(await db.outbox.count()).toBe(0);
    expect(uploads).toEqual([]);
  });

  it('stops sharing when the workspace closes', async () => {
    useSyncStore.getState().stop();
    useScanStore.setState({ activeRun: run('running') });
    useScanStore.setState({ activeRun: run('completed') });
    await new Promise((r) => setTimeout(r, 20));
    expect(await db.outbox.count()).toBe(0);
  });
});
