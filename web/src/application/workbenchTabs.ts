import type { SavedTree } from '../domain/savedRequests';

export const MAX_WORKBENCH_TABS = 20;
export const TABS_STORAGE_PREFIX = 'bhramastra:workbench:tabs:';
/** Draft snapshots above this UTF-8 size overflow into IndexedDB (when available) instead of localStorage. */
export const LARGE_TABS_BYTES = 256 * 1024;
const IDB_NAME = 'bhramastra-workbench-tabs';
const IDB_STORE = 'snapshots';

export interface ResponseSummary {
  status: number;
  elapsedMs: number | null;
  truncated: boolean;
}

export interface WorkbenchTab<TDraft> {
  id: string;
  /** Undefined for a new unsaved request. */
  requestId?: string;
  /** Revision this tab started from (for conflict detection on restore). */
  baseRevision?: number;
  /** Saved folder ID when linked to a saved request. */
  folderId?: string;
  draft: TDraft;
  dirty: boolean;
  title: string;
  /** True when the saved head moved ahead of `baseRevision` on restore. */
  changedElsewhere?: boolean;
  /** True when the saved request was deleted before restore (kept open as an unsaved copy). */
  deletedElsewhere?: boolean;
  /** True when the request was saved by a newer Console and must stay read-only. */
  unreadable?: boolean;
  /** Summary only — response bodies are never persisted. */
  lastResponse?: ResponseSummary;
}

export interface WorkbenchTabsState<TDraft> {
  tabs: WorkbenchTab<TDraft>[];
  activeId: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function tabsStorageKey(userId: string, workspaceId: string): string {
  return `${TABS_STORAGE_PREFIX}${userId}:${workspaceId}`;
}

export function createInitialTabsState<TDraft>(tab: WorkbenchTab<TDraft>): WorkbenchTabsState<TDraft> {
  return { tabs: [tab], activeId: tab.id };
}

export function activeTabOf<TDraft>(state: WorkbenchTabsState<TDraft>): WorkbenchTab<TDraft> {
  return state.tabs.find((t) => t.id === state.activeId) ?? state.tabs[0]!;
}

export function focusTab<TDraft>(state: WorkbenchTabsState<TDraft>, id: string): WorkbenchTabsState<TDraft> {
  if (state.activeId === id || !state.tabs.some((t) => t.id === id)) return state;
  return { ...state, activeId: id };
}

export function switchRelativeTab<TDraft>(state: WorkbenchTabsState<TDraft>, delta: 1 | -1): WorkbenchTabsState<TDraft> {
  if (state.tabs.length <= 1) return state;
  const idx = state.tabs.findIndex((t) => t.id === state.activeId);
  const current = idx >= 0 ? idx : 0;
  const next = (current + delta + state.tabs.length) % state.tabs.length;
  return { ...state, activeId: state.tabs[next]!.id };
}

export type OpenTabResult<TDraft> =
  | { ok: true; state: WorkbenchTabsState<TDraft>; reused: boolean }
  | { ok: false; reason: 'limit_reached'; state: WorkbenchTabsState<TDraft> };

/** Opens a new unsaved tab, enforcing `MAX_WORKBENCH_TABS`. */
export function addNewTab<TDraft>(state: WorkbenchTabsState<TDraft>, tab: WorkbenchTab<TDraft>): OpenTabResult<TDraft> {
  if (state.tabs.length >= MAX_WORKBENCH_TABS) {
    return { ok: false, reason: 'limit_reached', state };
  }
  return {
    ok: true,
    reused: false,
    state: { tabs: [...state.tabs, tab], activeId: tab.id },
  };
}

/**
 * Opens a saved request tab (or focuses the existing tab with the same `requestId`).
 * When `replaceIfEmptyNew` is true and the sole tab is a clean, unattached draft, replaces it in place.
 */
export function openRequestTab<TDraft>(
  state: WorkbenchTabsState<TDraft>,
  tab: WorkbenchTab<TDraft>,
  replaceIfEmptyNew = false,
): OpenTabResult<TDraft> {
  if (tab.requestId) {
    const existing = state.tabs.find((t) => t.requestId === tab.requestId);
    if (existing) {
      return { ok: true, reused: true, state: { ...state, activeId: existing.id } };
    }
  }
  if (replaceIfEmptyNew && state.tabs.length === 1) {
    const only = state.tabs[0]!;
    if (!only.requestId && !only.dirty && !only.deletedElsewhere && !only.unreadable) {
      return { ok: true, reused: false, state: { tabs: [tab], activeId: tab.id } };
    }
  }
  return addNewTab(state, tab);
}

/** Closes a tab by id. If it was the last tab, replaces it with `createFallback()`. */
export function closeTab<TDraft>(
  state: WorkbenchTabsState<TDraft>,
  id: string,
  createFallback: () => WorkbenchTab<TDraft>,
): WorkbenchTabsState<TDraft> {
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx < 0) return state;
  if (state.tabs.length === 1) {
    const fallback = createFallback();
    return { tabs: [fallback], activeId: fallback.id };
  }
  const remaining = state.tabs.filter((t) => t.id !== id);
  if (state.activeId !== id) return { ...state, tabs: remaining };
  const nextIdx = Math.min(idx, remaining.length - 1);
  return { tabs: remaining, activeId: remaining[nextIdx]!.id };
}

export function updateTab<TDraft>(
  state: WorkbenchTabsState<TDraft>,
  id: string,
  updater: (tab: WorkbenchTab<TDraft>) => WorkbenchTab<TDraft>,
): WorkbenchTabsState<TDraft> {
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== id) return tab;
    const next = updater(tab);
    if (next !== tab) changed = true;
    return next;
  });
  return changed ? { ...state, tabs } : state;
}

export interface ReconcileSummary {
  deletedTitles: string[];
  changedTitles: string[];
}

/**
 * Reconciles restored tabs against the freshly loaded workspace tree without auto-merging.
 * Deleted saved requests detach as unsaved copies; older `baseRevision` tabs are marked `changedElsewhere`.
 */
export function reconcileRestoredTabs<TDraft>(
  state: WorkbenchTabsState<TDraft>,
  tree: SavedTree,
): { state: WorkbenchTabsState<TDraft>; summary: ReconcileSummary } {
  const byId = new Map(tree.requests.map((r) => [r.id, r]));
  const deletedTitles: string[] = [];
  const changedTitles: string[] = [];
  let changed = false;

  const tabs = state.tabs.map((tab) => {
    if (!tab.requestId) return tab;
    const head = byId.get(tab.requestId);
    if (!head) {
      changed = true;
      deletedTitles.push(tab.title);
      return {
        ...tab,
        requestId: undefined,
        baseRevision: undefined,
        folderId: undefined,
        dirty: true,
        unreadable: false,
        changedElsewhere: false,
        deletedElsewhere: true,
      };
    }
    const older = tab.baseRevision !== undefined && head.revision > tab.baseRevision;
    const nextChanged = older || tab.changedElsewhere === true;
    const nextTitle = tab.dirty ? tab.title : head.name;
    if (nextChanged !== (tab.changedElsewhere === true) || nextTitle !== tab.title || tab.folderId !== head.folderId) {
      changed = true;
      if (older && !tab.changedElsewhere) changedTitles.push(nextTitle);
      return {
        ...tab,
        title: nextTitle,
        folderId: head.folderId,
        ...(nextChanged ? { changedElsewhere: true } : {}),
      };
    }
    return tab;
  });

  return {
    state: changed ? { ...state, tabs } : state,
    summary: { deletedTitles, changedTitles },
  };
}

interface StoredTabsPayload<TDraft> {
  version: 1;
  activeId: string;
  tabs: WorkbenchTab<TDraft>[];
}

interface StoredPointerPayload {
  version: 1;
  storage: 'indexeddb';
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanResponseSummary(value: unknown): ResponseSummary | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.status !== 'number' || !Number.isInteger(value.status)) return undefined;
  const elapsedMs = value.elapsedMs === null || (typeof value.elapsedMs === 'number' && Number.isFinite(value.elapsedMs))
    ? value.elapsedMs
    : null;
  if (typeof value.truncated !== 'boolean') return undefined;
  return { status: value.status, elapsedMs, truncated: value.truncated };
}

/** Strips runtime-only fields and sanitizes drafts so secrets and response bodies are never persisted. */
export function serializeTabsForStorage<TDraft>(
  state: WorkbenchTabsState<TDraft>,
  sanitizeDraft: (draft: TDraft) => TDraft,
): string {
  const payload: StoredTabsPayload<TDraft> = {
    version: 1,
    activeId: state.activeId,
    tabs: state.tabs.slice(0, MAX_WORKBENCH_TABS).map((tab) => ({
      id: tab.id,
      ...(tab.requestId ? { requestId: tab.requestId } : {}),
      ...(typeof tab.baseRevision === 'number' ? { baseRevision: tab.baseRevision } : {}),
      ...(tab.folderId ? { folderId: tab.folderId } : {}),
      draft: sanitizeDraft(tab.draft),
      dirty: Boolean(tab.dirty),
      title: tab.title.trim() || 'New request',
      ...(tab.changedElsewhere ? { changedElsewhere: true } : {}),
      ...(tab.deletedElsewhere ? { deletedElsewhere: true } : {}),
      ...(tab.unreadable ? { unreadable: true } : {}),
      ...(tab.lastResponse ? { lastResponse: cleanResponseSummary(tab.lastResponse) } : {}),
    })),
  };
  return JSON.stringify(payload);
}

/** Parses and validates a stored tabs snapshot. Returns null on corrupt or incompatible data (never throws). */
export function parseStoredTabs<TDraft>(
  raw: string | null | undefined,
  validateDraft: (value: unknown) => TDraft | null,
): WorkbenchTabsState<TDraft> | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.tabs)) return null;
  const seen = new Set<string>();
  const tabs: WorkbenchTab<TDraft>[] = [];
  for (const entry of parsed.tabs) {
    if (tabs.length >= MAX_WORKBENCH_TABS) break;
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim() || seen.has(entry.id)) continue;
    const draft = validateDraft(entry.draft);
    if (!draft) continue;
    seen.add(entry.id);
    const lastResponse = cleanResponseSummary(entry.lastResponse);
    tabs.push({
      id: entry.id,
      ...(typeof entry.requestId === 'string' && entry.requestId ? { requestId: entry.requestId } : {}),
      ...(typeof entry.baseRevision === 'number' && Number.isInteger(entry.baseRevision) && entry.baseRevision >= 1
        ? { baseRevision: entry.baseRevision }
        : {}),
      ...(typeof entry.folderId === 'string' && entry.folderId ? { folderId: entry.folderId } : {}),
      draft,
      dirty: Boolean(entry.dirty),
      title: typeof entry.title === 'string' && entry.title.trim() ? entry.title : 'New request',
      ...(entry.changedElsewhere === true ? { changedElsewhere: true } : {}),
      ...(entry.deletedElsewhere === true ? { deletedElsewhere: true } : {}),
      ...(entry.unreadable === true ? { unreadable: true } : {}),
      ...(lastResponse ? { lastResponse } : {}),
    });
  }
  if (tabs.length === 0) return null;
  const activeId = typeof parsed.activeId === 'string' && seen.has(parsed.activeId) ? parsed.activeId : tabs[0]!.id;
  return { tabs, activeId };
}

function isIndexedDbPointer(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredPointerPayload>;
    return parsed.version === 1 && parsed.storage === 'indexeddb';
  } catch {
    return false;
  }
}

function openTabsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(IDB_STORE)) {
          request.result.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbSnapshot(key: string, value: string): Promise<boolean> {
  const db = await openTabsDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); resolve(false); };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function readIdbSnapshot(key: string): Promise<string | null> {
  const db = await openTabsDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => { db.close(); resolve(typeof req.result === 'string' ? req.result : null); };
      req.onerror = () => { db.close(); resolve(null); };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function removeIdbSnapshot(key: string): Promise<void> {
  const db = await openTabsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    } catch {
      db.close();
      resolve();
    }
  });
}

export function loadTabsSync<TDraft>(
  storage: StorageLike | null,
  userId: string,
  workspaceId: string,
  validateDraft: (value: unknown) => TDraft | null,
): { state: WorkbenchTabsState<TDraft> | null; pendingIdb: boolean } {
  if (!storage) return { state: null, pendingIdb: false };
  try {
    const raw = storage.getItem(tabsStorageKey(userId, workspaceId));
    if (isIndexedDbPointer(raw)) return { state: null, pendingIdb: true };
    return { state: parseStoredTabs(raw, validateDraft), pendingIdb: false };
  } catch {
    return { state: null, pendingIdb: false };
  }
}

export async function loadTabsFromIdb<TDraft>(
  userId: string,
  workspaceId: string,
  validateDraft: (value: unknown) => TDraft | null,
): Promise<WorkbenchTabsState<TDraft> | null> {
  const raw = await readIdbSnapshot(tabsStorageKey(userId, workspaceId));
  return parseStoredTabs(raw, validateDraft);
}

const idbWriteSeq = new Map<string, number>();

/**
 * Persists tabs to `localStorage`, overflowing to `indexedDB` only when the serialized payload exceeds 256 KiB.
 * Never throws on storage quota or privacy-mode errors.
 */
export function saveTabs<TDraft>(
  storage: StorageLike | null,
  userId: string,
  workspaceId: string,
  state: WorkbenchTabsState<TDraft>,
  sanitizeDraft: (draft: TDraft) => TDraft,
): void {
  if (!storage) return;
  const key = tabsStorageKey(userId, workspaceId);
  const seq = (idbWriteSeq.get(key) ?? 0) + 1;
  idbWriteSeq.set(key, seq);
  const encoded = serializeTabsForStorage(state, sanitizeDraft);
  const byteLength = new TextEncoder().encode(encoded).byteLength;
  const persistToIdb = () => {
    void writeIdbSnapshot(key, encoded).then((ok) => {
      if (!ok || idbWriteSeq.get(key) !== seq) return;
      try {
        const pointer: StoredPointerPayload = { version: 1, storage: 'indexeddb' };
        storage.setItem(key, JSON.stringify(pointer));
      } catch {
        // Ignore quota errors on pointer write.
      }
    });
  };
  try {
    if (byteLength > LARGE_TABS_BYTES) {
      persistToIdb();
      return;
    }
    storage.setItem(key, encoded);
    void removeIdbSnapshot(key);
  } catch {
    persistToIdb();
  }
}
