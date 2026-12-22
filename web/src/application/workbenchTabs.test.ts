import { describe, expect, it } from 'vitest';
import {
  activeTabOf,
  addNewTab,
  closeTab,
  createInitialTabsState,
  focusTab,
  LARGE_TABS_BYTES,
  loadTabsSync,
  MAX_WORKBENCH_TABS,
  openRequestTab,
  parseStoredTabs,
  reconcileRestoredTabs,
  saveTabs,
  serializeTabsForStorage,
  switchRelativeTab,
  tabsStorageKey,
  type StorageLike,
  type WorkbenchTab,
} from './workbenchTabs';

interface FakeDraft {
  url: string;
  token?: string;
}

const makeTab = (id: string, over: Partial<WorkbenchTab<FakeDraft>> = {}): WorkbenchTab<FakeDraft> => ({
  id,
  draft: { url: `https://api.test/${id}` },
  dirty: false,
  title: id,
  ...over,
});

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

const validateDraft = (v: unknown): FakeDraft | null => {
  if (!v || typeof v !== 'object' || typeof (v as FakeDraft).url !== 'string') return null;
  return { url: (v as FakeDraft).url };
};

describe('workbenchTabs (WB-REQ-05)', () => {
  it('opens, focuses existing without replacing edits, replaces clean empty tab, and cycles tabs', () => {
    let state = createInitialTabsState(makeTab('t1', { draft: { url: '' } }));
    const opened = openRequestTab(state, makeTab('t2', { requestId: 'r1', baseRevision: 1, title: 'List items' }), true);
    expect(opened.ok).toBe(true);
    state = opened.state;
    expect(state.tabs).toHaveLength(1);
    expect(activeTabOf(state).id).toBe('t2');

    state = { ...state, tabs: state.tabs.map((t) => ({ ...t, dirty: true, draft: { url: 'https://edited.test' } })) };
    const second = addNewTab(state, makeTab('t3', { requestId: 'r2', title: 'Other' }));
    expect(second.ok).toBe(true);
    state = second.state;
    expect(activeTabOf(state).id).toBe('t3');

    const refocused = openRequestTab(state, makeTab('t4', { requestId: 'r1', title: 'Fresh' }));
    expect(refocused.ok).toBe(true);
    if (!refocused.ok) return;
    expect(refocused.reused).toBe(true);
    expect(activeTabOf(refocused.state).draft.url).toBe('https://edited.test');

    expect(activeTabOf(switchRelativeTab(refocused.state, 1)).id).toBe('t3');
    expect(activeTabOf(switchRelativeTab(refocused.state, -1)).id).toBe('t3');
    expect(activeTabOf(focusTab(refocused.state, 't2')).id).toBe('t2');
  });

  it('enforces the 20-tab limit and falls back safely when closing the last tab', () => {
    let state = createInitialTabsState(makeTab('t0'));
    for (let i = 1; i < MAX_WORKBENCH_TABS; i++) {
      const res = addNewTab(state, makeTab(`t${i}`));
      expect(res.ok).toBe(true);
      state = res.state;
    }
    const overflow = addNewTab(state, makeTab('t20'));
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.reason).toBe('limit_reached');

    const single = closeTab(createInitialTabsState(makeTab('only')), 'only', () => makeTab('fresh'));
    expect(single.tabs.map((t) => t.id)).toEqual(['fresh']);
    expect(single.activeId).toBe('fresh');
  });

  it('reconciles restored tabs against deleted requests and newer revisions without auto-merging', () => {
    const state = {
      activeId: 't1',
      tabs: [
        makeTab('t1', { requestId: 'r-deleted', baseRevision: 1, title: 'Gone' }),
        makeTab('t2', { requestId: 'r-newer', baseRevision: 1, title: 'Orders', dirty: true }),
      ],
    };
    const reconciled = reconcileRestoredTabs(state, {
      folders: [],
      requests: [{ id: 'r-newer', folderId: 'f1', name: 'Orders v2', method: 'GET', revision: 2, updatedAt: '', updatedByName: null }],
    });
    expect(reconciled.summary).toEqual({ deletedTitles: ['Gone'], changedTitles: ['Orders'] });
    expect(reconciled.state.tabs[0]).toMatchObject({ requestId: undefined, dirty: true, deletedElsewhere: true });
    expect(reconciled.state.tabs[1]).toMatchObject({ requestId: 'r-newer', baseRevision: 1, changedElsewhere: true, dirty: true });
  });

  it('sanitizes secrets, omits response bodies, and handles corrupted storage gracefully', () => {
    const canary = 'token-canary-777';
    const state = createInitialTabsState(makeTab('t1', {
      draft: { url: 'https://api.test', token: canary },
      lastResponse: { status: 200, elapsedMs: 42, truncated: false },
    }));
    const raw = serializeTabsForStorage(state, (d) => ({ url: d.url }));
    expect(raw).not.toContain(canary);

    const storage = memoryStorage();
    saveTabs(storage, 'u1', 'w1', state, (d) => ({ url: d.url }));
    const loaded = loadTabsSync(storage, 'u1', 'w1', validateDraft);
    expect(loaded.pendingIdb).toBe(false);
    expect(loaded.state?.tabs[0]?.lastResponse).toEqual({ status: 200, elapsedMs: 42, truncated: false });

    expect(parseStoredTabs('{bad json', validateDraft)).toBeNull();
    expect(parseStoredTabs(JSON.stringify({ version: 2, tabs: [] }), validateDraft)).toBeNull();
    storage.setItem(tabsStorageKey('u1', 'w1'), JSON.stringify({ version: 1, storage: 'indexeddb' }));
    expect(loadTabsSync(storage, 'u1', 'w1', validateDraft)).toEqual({ state: null, pendingIdb: true });
    expect(LARGE_TABS_BYTES).toBe(256 * 1024);
  });
});
