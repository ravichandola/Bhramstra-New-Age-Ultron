import { create } from 'zustand';
import { setShareTarget, type SharedChange, type ShareTarget } from '../backend/shareTarget';
import { createSyncEngine, type SyncClient, type SyncEngine, type SyncStatus, type SyncTable, type TableAdapter } from '../backend/sync';
import { supabaseSyncClient, type WorkspaceRules } from '../backend/syncClient';
import { testCaseAdapter } from '../backend/testCaseSync';
import { blockAdapter } from '../backend/blockSync';
import { recordAdapters } from '../backend/recordSync';
import { settingsAdapters, shareScan } from '../backend/settingsSync';
import { elementAdapter } from '../backend/elementSync';
import { useElementStore } from './useElementStore';
import { isTerminalScanStatus } from '../scan/contracts';
import { useScanStore } from './useScanStore';
import { useSessionStore } from './useSessionStore';
import { chromeRegressionClient } from '../services/regressionService';
import { useManualStore } from './useManualStore';
import { useSuiteStore } from './useSuiteStore';
import { notify } from '../shared/confirm';
import { useTestCaseStore } from './useTestCaseStore';
import { useBlockStore } from './useBlockStore';

/** How often the panel looks for changes when Realtime is quiet. */
const POLL_MS = 60_000;

type LiveClient = SyncClient & {
  subscribe?: (table: SyncTable, workspaceId: string, onChange: () => void) => () => void;
  rules?: (workspaceId: string) => Promise<WorkspaceRules | null>;
};

interface SyncState extends SyncStatus {
  /** The workspace being synced, or null when nothing is shared. */
  workspaceId: string | null;
  /** Who is signed in, the open workspace and its review rules; null when nothing is shared. */
  target: ShareTarget | null;
  start: (target: Omit<ShareTarget, 'allowSelfApproval' | 'approvalsRequired' | 'attachRecording'>) => Promise<void>;
  stop: () => void;
  /** Push and pull now (panel opened, back online, after a change). */
  syncNow: () => Promise<void>;
}

const SHARED_SCAN_STATUSES = new Set(['completed', 'partial']);

const IDLE: SyncStatus = { phase: 'idle', pending: 0, problem: null, lastSyncedAt: null };

/** Extra tables registered by later phases (suites, runs, scans…). */
const extraAdapters: Array<() => TableAdapter> = [];
export function registerSyncAdapter(make: () => TableAdapter): void {
  extraAdapters.push(make);
}

/** Built lazily so tests can pass a fake client. */
let makeClient: () => LiveClient = supabaseSyncClient;
export function setSyncClientFactory(factory: () => LiveClient): void {
  makeClient = factory;
}

let engine: SyncEngine | null = null;
let startedWith = '';
let teardown: Array<() => void> = [];
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export const useSyncStore = create<SyncState>((set, get) => {
  const schedule = () => {
    if (retryTimer) clearTimeout(retryTimer);
    const ws = get().workspaceId;
    if (!engine || !ws) return;
    void engine.nextRetryAt(ws).then((at) => {
      if (at === null || get().workspaceId !== ws) return;
      retryTimer = setTimeout(() => void get().syncNow(), Math.max(1000, at - Date.now()));
    });
  };

  return {
    ...IDLE,
    workspaceId: null,
    target: null,

    start: async (base) => {
      const key = JSON.stringify(base);
      if (get().workspaceId === base.workspaceId && engine && startedWith === key) {
        await get().syncNow();
        return;
      }
      get().stop();
      const client = makeClient();
      const adapters: TableAdapter[] = [
        testCaseAdapter({
          afterApply: () => useTestCaseStore.getState().loadAll(),
          onRejected: async (id, op, message) => {
            const ws = get().workspaceId;
            useTestCaseStore.setState({ error: { id, message } });
            notify(message, 'error');
            // The local copy may now differ from the server: fetch the table again from the start.
            if (engine && ws && (op === 'withdraw' || op === 'delete')) await engine.resetCursor(ws, 'test_cases');
          },
        }),
        ...recordAdapters({
          afterApply: async () => {
            await Promise.all([useSuiteStore.getState().load(), useManualStore.getState().load()]);
          },
          fetchArtifact: async (runId, path) => {
            const file = await chromeRegressionClient.runFile(runId, 'artifact', path);
            const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
            return new Blob([bytes], { type: file.contentType.split(';')[0] });
          },
        }),
        ...settingsAdapters(() => useSessionStore.getState().refreshShared()),
        elementAdapter(() => useElementStore.getState().load()),
        blockAdapter({
          afterApply: () => useBlockStore.getState().load(),
          onRejected: async (_id, _op, message) => {
            const ws = get().workspaceId;
            useBlockStore.setState({ error: message });
            notify(message, 'error');
            // A refused delete leaves the block on the server: fetch it again.
            if (engine && ws) await engine.resetCursor(ws, 'reusable_blocks');
          },
        }),
        ...extraAdapters.map((make) => make()),
      ];
      const workspaceId = base.workspaceId;
      startedWith = key;
      engine = createSyncEngine({
        client,
        adapters,
        onStatus: (status) => {
          if (get().workspaceId === workspaceId) set(status);
        },
      });
      const live = engine;
      set({ ...IDLE, workspaceId });
      const enqueue = async (entry: SharedChange) => {
        await live.enqueue({ ...entry, workspaceId: entry.workspaceId ?? workspaceId });
        void get().syncNow();
      };
      const first: ShareTarget = { ...base, allowSelfApproval: false, approvalsRequired: 1, attachRecording: true };
      setShareTarget(first, enqueue);
      set({ target: first });
      void Promise.resolve(client.rules?.(workspaceId) ?? null)
        .then((rules) => {
          if (rules && get().workspaceId === workspaceId) {
            const next: ShareTarget = { ...base, allowSelfApproval: rules.allow_self_approval, approvalsRequired: rules.approvals_required, attachRecording: rules.attach_recording };
            setShareTarget(next, enqueue);
            set({ target: next });
          }
        })
        .catch(() => undefined);

      const onOnline = () => void get().syncNow();
      const onVisible = () => {
        if (document.visibilityState === 'visible') void get().syncNow();
      };
      window.addEventListener('online', onOnline);
      document.addEventListener('visibilitychange', onVisible);
      const poll = setInterval(() => void get().syncNow(), POLL_MS);
      teardown.push(() => window.removeEventListener('online', onOnline));
      teardown.push(() => document.removeEventListener('visibilitychange', onVisible));
      teardown.push(() => clearInterval(poll));
      if (client.subscribe) {
        for (const adapter of adapters) {
          if (adapter.pull === false) continue;
          teardown.push(client.subscribe(adapter.table, workspaceId, () => void live.pull(workspaceId, [adapter.table])));
        }
      }
      // A scan that finishes while the workspace is open is shared with the team (finished or partial only).
      teardown.push(useScanStore.subscribe((state, prev) => {
        const run = state.activeRun;
        const before = prev.activeRun;
        if (!run || !before || run.runId !== before.runId) return;
        if (isTerminalScanStatus(before.status) || !SHARED_SCAN_STATUSES.has(run.status)) return;
        void shareScan(run);
      }));
      await Promise.all([useTestCaseStore.getState().loadAll(), useSessionStore.getState().refreshShared(), useBlockStore.getState().load()]);
      await get().syncNow();
    },

    stop: () => {
      for (const fn of teardown) fn();
      teardown = [];
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      engine = null;
      startedWith = '';
      setShareTarget(null, null);
      set({ ...IDLE, workspaceId: null, target: null });
      void useSessionStore.getState().refreshShared();
    },

    syncNow: async () => {
      const ws = get().workspaceId;
      if (!engine || !ws) return;
      await engine.sync(ws);
      schedule();
    },
  };
});
