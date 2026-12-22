import { looksLikeCredentialLiteral, type SavedRequestContent } from '@bhramastra/api-contracts';
import { isCredentialName } from '@bhramastra/api-core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useServices } from '../../application/services';
import {
  activeTabOf,
  addNewTab,
  closeTab,
  createInitialTabsState,
  focusTab,
  loadTabsFromIdb,
  loadTabsSync,
  MAX_WORKBENCH_TABS,
  openRequestTab,
  reconcileRestoredTabs,
  saveTabs,
  switchRelativeTab,
  updateTab,
  type ResponseSummary,
  type WorkbenchTab,
  type WorkbenchTabsState,
} from '../../application/workbenchTabs';
import type { ExtractionRow, TestRow } from '../../domain/requestTests';
import type { OpenedRequest } from '../../domain/savedRequests';
import { useFeedback } from '../../shared/feedback';
import { DISCARD, useLeaveGuard } from '../../shared/leaveGuard';
import { message, useLoad } from '../../shared/useLoad';
import { contentToDraft, draftToContent, isDirty } from './draftContent';
import { EMPTY_DRAFT, type Draft, type DraftAuth, type DraftMultipartPart } from './draftRequest';
import type { RequestRow } from './RequestRows';
import type { SaveTarget } from './useRequestDocument';

const SAVE_DEBOUNCE_MS = 500;
const TEMPLATE_ONLY = /^(?:[A-Za-z][A-Za-z-]*\s+)?\{\{[^{}]+\}\}$/;

const isMissingRequestError = (error: unknown): boolean => {
  if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'P0002') return true;
  return /saved request no longer exists/i.test(message(error));
};

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function collectCredentialTemplateVars(draft: Draft): Set<string> {
  const names = new Set<string>();
  const collect = (text: string) => {
    for (const match of text.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)) names.add(match[1]!);
  };
  for (const row of [...draft.query, ...draft.headers]) {
    if (isCredentialName(row.key.trim())) collect(row.value);
  }
  for (const part of draft.multipartParts) {
    if (part.kind === 'text' && isCredentialName(part.key.trim())) collect(part.value);
  }
  const inlineQuery = draft.url.split('#')[0]?.split('?')[1];
  if (inlineQuery) {
    for (const [k, v] of new URLSearchParams(inlineQuery)) {
      if (isCredentialName(k)) collect(v);
    }
  }
  if (draft.auth.type === 'basic') collect(draft.auth.username);
  if (draft.auth.type === 'api_key') collect(draft.auth.name);
  return names;
}

const keepSafePairValue = (key: string, value: string): string => {
  if (!isCredentialName(key.trim())) return value;
  const trimmed = value.trim();
  return trimmed === '' || TEMPLATE_ONLY.test(trimmed) ? value : '';
};

/** Strips in-memory File objects and credential values before persisting any draft to browser storage. */
export function sanitizeDraftForStorage(draft: Draft): Draft {
  const secretVars = collectCredentialTemplateVars(draft);
  return {
    ...draft,
    query: draft.query.map((row) => ({ ...row, value: keepSafePairValue(row.key, row.value) })),
    headers: draft.headers.map((row) => ({ ...row, value: keepSafePairValue(row.key, row.value) })),
    variables: draft.variables.map((row) => (
      isCredentialName(row.key.trim()) || secretVars.has(row.key.trim()) ? { ...row, value: '' } : { ...row }
    )),
    // A pasted credential in a check is not kept in browser storage; the row stays so the person sees it is empty.
    tests: draft.tests.map((row) => (looksLikeCredentialLiteral(row.expected) ? { ...row, expected: '' } : { ...row })),
    extractions: draft.extractions.map((row) => ({ ...row })),
    auth: { ...draft.auth },
    multipartParts: draft.multipartParts.map(({ file: _file, ...part }) => ({
      ...part,
      value: part.kind === 'text' ? keepSafePairValue(part.key, part.value) : '',
    })),
    binaryFile: undefined,
  };
}

function isRow(v: unknown): v is RequestRow {
  return isRecord(v) && typeof v.id === 'number' && typeof v.key === 'string' && typeof v.value === 'string' && typeof v.enabled === 'boolean';
}

function isMultipartPart(v: unknown): v is DraftMultipartPart {
  return isRecord(v)
    && typeof v.id === 'number'
    && (v.kind === 'text' || v.kind === 'file')
    && typeof v.key === 'string'
    && typeof v.value === 'string'
    && typeof v.fileRef === 'string'
    && typeof v.contentType === 'string'
    && typeof v.enabled === 'boolean';
}

const TEST_TYPES_SET = new Set(['status', 'header', 'jsonPath', 'jsonSchema', 'responseTime', 'bodyContains']);
const EXTRACTION_FROM_SET = new Set(['jsonPath', 'header', 'regex']);

function isTestRow(v: unknown): v is TestRow {
  return isRecord(v) && typeof v.id === 'number' && typeof v.type === 'string' && TEST_TYPES_SET.has(v.type)
    && typeof v.op === 'string' && typeof v.target === 'string' && typeof v.expected === 'string';
}

function isExtractionRow(v: unknown): v is ExtractionRow {
  return isRecord(v) && typeof v.id === 'number' && typeof v.name === 'string'
    && typeof v.from === 'string' && EXTRACTION_FROM_SET.has(v.from) && typeof v.expr === 'string';
}

function isDraftAuth(v: unknown): v is DraftAuth {
  if (!isRecord(v) || typeof v.type !== 'string') return false;
  if (v.type === 'none') return true;
  if (v.type === 'profile') return typeof v.name === 'string';
  if (v.type === 'bearer') return typeof v.secret === 'string';
  if (v.type === 'api_key') return (v.location === 'header' || v.location === 'query') && typeof v.name === 'string' && typeof v.secret === 'string';
  if (v.type === 'basic') return typeof v.username === 'string' && typeof v.secret === 'string';
  if (v.type === 'oauth2') {
    return (v.grant === 'client_credentials' || v.grant === 'authorization_code')
      && typeof v.tokenUrl === 'string'
      && typeof v.authUrl === 'string'
      && typeof v.clientId === 'string'
      && typeof v.scopes === 'string'
      && typeof v.audience === 'string'
      && (v.clientAuth === 'basic' || v.clientAuth === 'body')
      && typeof v.secret === 'string';
  }
  return false;
}

export function validateStoredDraft(value: unknown): Draft | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.method !== 'string'
    || typeof value.url !== 'string'
    || !Array.isArray(value.query) || !value.query.every(isRow)
    || !Array.isArray(value.headers) || !value.headers.every(isRow)
    || !Array.isArray(value.variables) || !value.variables.every(isRow)
    || !isDraftAuth(value.auth)
    || (value.bodyKind !== 'none' && value.bodyKind !== 'raw' && value.bodyKind !== 'multipart' && value.bodyKind !== 'binary')
    || typeof value.mime !== 'string'
    || typeof value.text !== 'string'
    || !Array.isArray(value.multipartParts) || !value.multipartParts.every(isMultipartPart)
    || typeof value.binaryFileRef !== 'string'
    || typeof value.binaryContentType !== 'string'
    || typeof value.followRedirects !== 'boolean'
    || typeof value.maxRedirects !== 'number' || !Number.isFinite(value.maxRedirects)
    || typeof value.allowDowngrade !== 'boolean'
    // Tabs saved before checks existed have no such lists.
    || (value.tests !== undefined && !(Array.isArray(value.tests) && value.tests.every(isTestRow)))
    || (value.extractions !== undefined && !(Array.isArray(value.extractions) && value.extractions.every(isExtractionRow)))
  ) {
    return null;
  }
  return sanitizeDraftForStorage({
    method: value.method,
    url: value.url,
    query: value.query,
    headers: value.headers,
    variables: value.variables,
    auth: value.auth,
    bodyKind: value.bodyKind,
    mime: value.mime,
    text: value.text,
    multipartParts: value.multipartParts,
    binaryFileRef: value.binaryFileRef,
    binaryContentType: value.binaryContentType,
    followRedirects: value.followRedirects,
    maxRedirects: value.maxRedirects,
    allowDowngrade: value.allowDowngrade,
    tests: (value.tests as TestRow[] | undefined) ?? [],
    extractions: (value.extractions as ExtractionRow[] | undefined) ?? [],
  });
}

const nextTabId = (counter: { current: number }): string => `tab-${Date.now().toString(36)}-${++counter.current}`;

const makeBlankTab = (id: string, draft: Draft = EMPTY_DRAFT): WorkbenchTab<Draft> => ({
  id,
  draft,
  dirty: isDirty(draft, null),
  title: 'New request',
});

function buildRestoreNotice(state: WorkbenchTabsState<Draft>, deletedTitles: string[] = [], changedTitles: string[] = []): string | null {
  const parts: string[] = [];
  if (state.tabs.some((t) => t.dirty) || state.tabs.length > 1) {
    parts.push('Restored your unsaved work.');
  }
  if (deletedTitles.length > 0) {
    parts.push(`${deletedTitles.join(', ')} was deleted by someone else and opened as an unsaved copy.`);
  }
  if (changedTitles.length > 0) {
    parts.push(`${changedTitles.join(', ')} changed by someone else. Save to review the conflict.`);
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

function getLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function synthesizedOpened(tab: WorkbenchTab<Draft>): OpenedRequest | null {
  if (!tab.requestId) return null;
  const parsed = tab.unreadable ? null : draftToContent(tab.draft);
  return {
    id: tab.requestId,
    name: tab.title,
    folderId: tab.folderId ?? '',
    revision: tab.baseRevision ?? 1,
    headRevision: tab.baseRevision ?? 1,
    contentHash: '',
    createdAt: '',
    createdByName: null,
    content: parsed && !('error' in parsed) ? parsed.content : null,
  };
}

/** Multi-tab Workbench document controller with debounced persistence, conflict detection, and safe restore. */
export function useWorkbenchTabs(workspaceId: string, userId?: string) {
  const { savedRequests } = useServices();
  const { confirm, toast } = useFeedback();
  const tree = useLoad(() => savedRequests.tree(workspaceId), [savedRequests, workspaceId]);
  const seqRef = useRef(0);
  const working = useRef(false);
  const tabGenRef = useRef(new Map<string, number>());
  const reconciledRef = useRef(false);
  const openInFlightRef = useRef(0);

  const initialLoad = useMemo(() => {
    if (!userId) return { state: null, pendingIdb: false };
    return loadTabsSync(getLocalStorage(), userId, workspaceId, validateStoredDraft);
  }, [userId, workspaceId]);

  const [state, setState] = useState<WorkbenchTabsState<Draft>>(() => (
    initialLoad.state ?? createInitialTabsState(makeBlankTab(nextTabId(seqRef)))
  ));
  const [openedByTab, setOpenedByTab] = useState<Record<string, OpenedRequest>>({});
  const [conflictByTab, setConflictByTab] = useState<Record<string, OpenedRequest>>({});
  const [saving, setSaving] = useState(false);
  const [restoredNotice, setRestoredNotice] = useState<string | null>(() => (
    initialLoad.state ? buildRestoreNotice(initialLoad.state) : null
  ));

  const stateRef = useRef(state);
  stateRef.current = state;
  const openedByTabRef = useRef(openedByTab);
  openedByTabRef.current = openedByTab;
  const restoredFromStorageRef = useRef(Boolean(initialLoad.state));

  // Reset state cleanly if the workspace or signed-in person changes.
  const scopeKey = `${userId ?? ''}:${workspaceId}`;
  const prevScopeRef = useRef(scopeKey);
  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    reconciledRef.current = false;
    const loaded = userId ? loadTabsSync(getLocalStorage(), userId, workspaceId, validateStoredDraft) : { state: null, pendingIdb: false };
    const next = loaded.state ?? createInitialTabsState(makeBlankTab(nextTabId(seqRef)));
    setState(next);
    setOpenedByTab({});
    setConflictByTab({});
    restoredFromStorageRef.current = Boolean(loaded.state);
    setRestoredNotice(loaded.state ? buildRestoreNotice(loaded.state) : null);
    if (loaded.pendingIdb && userId) {
      let cancelled = false;
      void loadTabsFromIdb(userId, workspaceId, validateStoredDraft).then((fromIdb) => {
        if (cancelled || !fromIdb) return;
        restoredFromStorageRef.current = true;
        setState(fromIdb);
        setRestoredNotice(buildRestoreNotice(fromIdb));
      });
      return () => { cancelled = true; };
    }
  }, [scopeKey, userId, workspaceId]);

  // Initial IndexedDB overflow restore on first mount.
  useEffect(() => {
    if (!initialLoad.pendingIdb || !userId) return;
    let cancelled = false;
    void loadTabsFromIdb(userId, workspaceId, validateStoredDraft).then((fromIdb) => {
      if (cancelled || !fromIdb) return;
      restoredFromStorageRef.current = true;
      setState(fromIdb);
      setRestoredNotice(buildRestoreNotice(fromIdb));
    });
    return () => { cancelled = true; };
  }, [initialLoad.pendingIdb, userId, workspaceId]);

  // Reconcile restored tabs once the saved tree arrives.
  useEffect(() => {
    if (!tree.data || !restoredFromStorageRef.current || reconciledRef.current) return;
    reconciledRef.current = true;
    setState((current) => {
      const result = reconcileRestoredTabs(current, tree.data!);
      const notice = buildRestoreNotice(result.state, result.summary.deletedTitles, result.summary.changedTitles);
      if (notice) setRestoredNotice(notice);
      return result.state;
    });
  }, [tree.data]);

  // Debounced persistence + immediate flush on visibilitychange / pagehide (only when signed in).
  useEffect(() => {
    if (!userId) return;
    const timer = window.setTimeout(() => {
      saveTabs(getLocalStorage(), userId, workspaceId, state, sanitizeDraftForStorage);
    }, SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [state, userId, workspaceId]);

  useEffect(() => {
    if (!userId) return;
    const flush = () => saveTabs(getLocalStorage(), userId, workspaceId, stateRef.current, sanitizeDraftForStorage);
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, [userId, workspaceId]);

  const active = activeTabOf(state);
  const opened = useMemo(() => (
    openedByTab[active.id] ?? (active.requestId ? synthesizedOpened(active) : null)
  ), [openedByTab, active]);
  const conflict = conflictByTab[active.id] ?? null;
  const unreadable = active.unreadable === true || (opened !== null && opened.content === null && !active.deletedElsewhere);
  const dirty = !unreadable && active.dirty;
  const anyDirty = state.tabs.some((t) => !t.unreadable && t.dirty);
  useLeaveGuard(anyDirty);

  const bumpGen = (tabId: string) => {
    const next = (tabGenRef.current.get(tabId) ?? 0) + 1;
    tabGenRef.current.set(tabId, next);
    return next;
  };
  const currentGen = (tabId: string) => tabGenRef.current.get(tabId) ?? 0;

  const setDraft = useCallback((nextDraft: Draft) => {
    const activeId = stateRef.current.activeId;
    const knownOpened = openedByTabRef.current[activeId];
    setState((current) => updateTab(current, activeId, (tab) => {
      if (tab.unreadable) return tab;
      const base = knownOpened?.content ?? null;
      const nextDirty = base ? isDirty(nextDraft, base) : (tab.requestId ? true : isDirty(nextDraft, null));
      return { ...tab, draft: nextDraft, dirty: nextDirty };
    }));
  }, []);

  const recordResponseSummary = useCallback((tabId: string, summary: ResponseSummary) => {
    setState((current) => updateTab(current, tabId, (tab) => ({ ...tab, lastResponse: summary })));
  }, []);

  const selectTab = useCallback((id: string) => {
    setState((current) => focusTab(current, id));
  }, []);

  const nextTab = useCallback(() => {
    setState((current) => switchRelativeTab(current, 1));
  }, []);

  const prevTab = useCallback(() => {
    setState((current) => switchRelativeTab(current, -1));
  }, []);

  const newRequest = useCallback(async () => {
    const tab = makeBlankTab(nextTabId(seqRef));
    const result = addNewTab(stateRef.current, tab);
    if (!result.ok) {
      toast(`You can keep up to ${MAX_WORKBENCH_TABS} tabs open. Close one before opening another.`, 'error');
      return;
    }
    setState(result.state);
  }, [toast]);

  const openDraft = useCallback(async (next: Draft) => {
    const tab = makeBlankTab(nextTabId(seqRef), next);
    const result = openRequestTab(stateRef.current, tab, true);
    if (!result.ok) {
      toast(`You can keep up to ${MAX_WORKBENCH_TABS} tabs open. Close one before opening another.`, 'error');
      return;
    }
    setState(result.state);
  }, [toast]);

  const openRequest = useCallback(async (id: string, revision?: number) => {
    const existing = stateRef.current.tabs.find((t) => t.requestId === id);
    if (existing && revision === undefined) {
      setState((current) => focusTab(current, existing.id));
      return;
    }
    const callId = ++openInFlightRef.current;
    try {
      const request = await savedRequests.open(workspaceId, id, revision);
      if (openInFlightRef.current !== callId) return;
      const tabId = existing?.id ?? nextTabId(seqRef);
      const nextDraft = request.content ? contentToDraft(request.content) : EMPTY_DRAFT;
      const tab: WorkbenchTab<Draft> = {
        id: tabId,
        requestId: request.id,
        baseRevision: request.headRevision,
        folderId: request.folderId,
        draft: nextDraft,
        dirty: false,
        title: request.name,
        unreadable: request.content === null,
      };
      if (existing) {
        bumpGen(existing.id);
        setState((current) => focusTab(updateTab(current, existing.id, () => tab), existing.id));
      } else {
        const res = openRequestTab(stateRef.current, tab, true);
        if (!res.ok) {
          toast(`You can keep up to ${MAX_WORKBENCH_TABS} tabs open. Close one before opening another.`, 'error');
          return;
        }
        setState(res.state);
      }
      setOpenedByTab((prev) => ({ ...prev, [tabId]: request }));
      setConflictByTab((prev) => {
        if (!(tabId in prev)) return prev;
        const copy = { ...prev };
        delete copy[tabId];
        return copy;
      });
    } catch (error) {
      if (openInFlightRef.current !== callId) return;
      toast(message(error), 'error');
      void tree.reload();
    }
  }, [savedRequests, workspaceId, toast, tree]);

  const closeTabById = useCallback(async (id: string) => {
    const target = stateRef.current.tabs.find((t) => t.id === id);
    if (!target) return;
    if (!target.unreadable && target.dirty) {
      const ok = await confirm(DISCARD);
      if (!ok) return;
    }
    bumpGen(id);
    setState((current) => closeTab(current, id, () => makeBlankTab(nextTabId(seqRef))));
    setOpenedByTab((prev) => {
      if (!(id in prev)) return prev;
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    setConflictByTab((prev) => {
      if (!(id in prev)) return prev;
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  }, [confirm]);

  const closeActiveTab = useCallback(() => {
    void closeTabById(stateRef.current.activeId);
  }, [closeTabById]);

  const detach = useCallback((requestId?: string) => {
    const targets = stateRef.current.tabs.filter((t) => (requestId ? t.requestId === requestId : t.id === stateRef.current.activeId));
    if (targets.length === 0) return;
    const ids = new Set(targets.map((t) => t.id));
    for (const id of ids) bumpGen(id);
    setState((current) => ({
      ...current,
      tabs: current.tabs.map((tab) => (
        ids.has(tab.id)
          ? {
            ...tab,
            requestId: undefined,
            baseRevision: undefined,
            folderId: undefined,
            dirty: true,
            title: 'New request',
            unreadable: false,
            changedElsewhere: false,
            deletedElsewhere: true,
          }
          : tab
      )),
    }));
    setOpenedByTab((prev) => {
      const copy = { ...prev };
      for (const id of ids) delete copy[id];
      return copy;
    });
    setConflictByTab((prev) => {
      const copy = { ...prev };
      for (const id of ids) delete copy[id];
      return copy;
    });
  }, []);

  const patchOpened = useCallback((patch: Partial<Pick<OpenedRequest, 'name' | 'folderId'>>, requestId?: string) => {
    const targetIds = new Set(
      stateRef.current.tabs
        .filter((t) => (requestId ? t.requestId === requestId : t.id === stateRef.current.activeId))
        .map((t) => t.id),
    );
    if (targetIds.size === 0) return;
    setState((current) => ({
      ...current,
      tabs: current.tabs.map((tab) => (
        targetIds.has(tab.id)
          ? {
            ...tab,
            ...(patch.name !== undefined ? { title: patch.name } : {}),
            ...(patch.folderId !== undefined ? { folderId: patch.folderId } : {}),
          }
          : tab
      )),
    }));
    setOpenedByTab((prev) => {
      const copy = { ...prev };
      for (const id of targetIds) {
        if (copy[id]) copy[id] = { ...copy[id]!, ...patch };
      }
      return copy;
    });
  }, []);

  async function guarded(work: () => Promise<void>, onMissing?: () => void) {
    if (working.current) return;
    working.current = true;
    setSaving(true);
    try {
      await work();
    } catch (error) {
      if (onMissing && isMissingRequestError(error)) onMissing();
      else toast(message(error), 'error');
      void tree.reload();
    } finally {
      working.current = false;
      setSaving(false);
    }
  }

  const contentOrToast = (draft: Draft): SavedRequestContent | null => {
    const result = draftToContent(draft);
    if ('error' in result) {
      toast(result.error, 'error');
      return null;
    }
    return result.content;
  };

  async function save() {
    const tab = activeTabOf(stateRef.current);
    const requestId = tab.requestId;
    if (!requestId || tab.unreadable) return;
    const content = contentOrToast(tab.draft);
    if (!content) return;
    const at = currentGen(tab.id);
    const expected = openedByTab[tab.id]?.headRevision ?? tab.baseRevision ?? 1;
    await guarded(async () => {
      const outcome = await savedRequests.save(workspaceId, requestId, content, expected);
      if (outcome.status === 'conflict') {
        setConflictByTab((prev) => ({ ...prev, [tab.id]: outcome.head }));
        if (stateRef.current.activeId !== tab.id) {
          toast('Not saved: someone saved a newer version first.', 'error');
        }
        return void tree.reload();
      }
      setOpenedByTab((prev) => ({ ...prev, [tab.id]: outcome.request }));
      setConflictByTab((prev) => {
        const copy = { ...prev };
        delete copy[tab.id];
        return copy;
      });
      setState((current) => updateTab(current, tab.id, (t) => ({
        ...t,
        baseRevision: outcome.request.headRevision,
        folderId: outcome.request.folderId,
        title: outcome.request.name,
        dirty: false,
        changedElsewhere: false,
        deletedElsewhere: false,
      })));
      toast(outcome.status === 'unchanged' ? 'No changes to save' : 'Saved');
      void tree.reload();
    }, () => {
      if (currentGen(tab.id) !== at) return;
      detach(requestId);
      toast('This request was deleted by someone else. Your draft is still open, unsaved — save it to keep a copy.', 'error');
    });
  }

  function loadTheirs() {
    const tabId = stateRef.current.activeId;
    const theirs = conflictByTab[tabId];
    if (!theirs) return;
    bumpGen(tabId);
    setOpenedByTab((prev) => ({ ...prev, [tabId]: theirs }));
    setConflictByTab((prev) => {
      const copy = { ...prev };
      delete copy[tabId];
      return copy;
    });
    setState((current) => updateTab(current, tabId, (t) => ({
      ...t,
      requestId: theirs.id,
      baseRevision: theirs.headRevision,
      folderId: theirs.folderId,
      title: theirs.name,
      draft: theirs.content ? contentToDraft(theirs.content) : EMPTY_DRAFT,
      dirty: false,
      unreadable: theirs.content === null,
      changedElsewhere: false,
      deletedElsewhere: false,
    })));
  }

  async function keepMine() {
    const tab = activeTabOf(stateRef.current);
    const theirs = conflictByTab[tab.id];
    if (!tab.requestId || !theirs) return;
    const content = contentOrToast(tab.draft);
    if (!content) return;
    const at = currentGen(tab.id);
    await guarded(async () => {
      const outcome = await savedRequests.save(workspaceId, tab.requestId!, content, theirs.headRevision);
      if (currentGen(tab.id) !== at) return void tree.reload();
      if (outcome.status === 'conflict') {
        setConflictByTab((prev) => ({ ...prev, [tab.id]: outcome.head }));
        return;
      }
      const updated = { ...outcome.request, name: theirs.name, folderId: theirs.folderId };
      setOpenedByTab((prev) => ({ ...prev, [tab.id]: updated }));
      setConflictByTab((prev) => {
        const copy = { ...prev };
        delete copy[tab.id];
        return copy;
      });
      setState((current) => updateTab(current, tab.id, (t) => ({
        ...t,
        baseRevision: updated.headRevision,
        folderId: updated.folderId,
        title: updated.name,
        dirty: false,
        changedElsewhere: false,
        deletedElsewhere: false,
      })));
      toast('Saved over their version. Theirs stays in the history.');
      void tree.reload();
    }, () => {
      if (currentGen(tab.id) !== at) return;
      detach(tab.requestId);
      toast('This request was deleted by someone else. Your draft is still open, unsaved — save it to keep a copy.', 'error');
    });
  }

  async function saveAs(target: SaveTarget): Promise<boolean> {
    const tab = activeTabOf(stateRef.current);
    const content = contentOrToast(tab.draft);
    if (!content) return false;
    let saved = false;
    await guarded(async () => {
      const folderId = target.folderId ?? (await savedRequests.createFolder(workspaceId, null, target.collectionName ?? 'My requests')).id;
      const created = await savedRequests.create(workspaceId, folderId, target.name, content);
      bumpGen(tab.id);
      setOpenedByTab((prev) => ({ ...prev, [tab.id]: created }));
      setConflictByTab((prev) => {
        const copy = { ...prev };
        delete copy[tab.id];
        return copy;
      });
      setState((current) => updateTab(current, tab.id, (t) => ({
        ...t,
        requestId: created.id,
        baseRevision: created.headRevision,
        folderId: created.folderId,
        title: created.name,
        dirty: false,
        unreadable: false,
        changedElsewhere: false,
        deletedElsewhere: false,
      })));
      toast('Saved');
      saved = true;
      void tree.reload();
    });
    return saved;
  }

  async function restore(revision: number): Promise<boolean> {
    const tab = activeTabOf(stateRef.current);
    if (!tab.requestId) return false;
    if (tab.unreadable) {
      toast('This request was saved by a newer Console and cannot be edited here.', 'error');
      return false;
    }
    if (tab.dirty && !(await confirm(DISCARD))) return false;
    const at = currentGen(tab.id);
    try {
      const old = await savedRequests.open(workspaceId, tab.requestId, revision);
      if (currentGen(tab.id) !== at) return false;
      if (!old.content) {
        toast('This revision was saved by a newer Console and cannot be opened here.', 'error');
        return false;
      }
      setState((current) => updateTab(current, tab.id, (t) => ({
        ...t,
        draft: contentToDraft(old.content!),
        dirty: true,
      })));
      setConflictByTab((prev) => {
        const copy = { ...prev };
        delete copy[tab.id];
        return copy;
      });
      toast(`Revision ${revision} loaded. Save to make it the newest.`);
      return true;
    } catch (error) {
      if (currentGen(tab.id) !== at) return false;
      toast(message(error), 'error');
      return false;
    }
  }

  return {
    tree,
    tabs: state.tabs,
    activeId: state.activeId,
    activeTab: active,
    draft: active.draft,
    setDraft,
    opened,
    unreadable,
    dirty,
    saving,
    conflict,
    restoredNotice,
    dismissRestoredNotice: () => setRestoredNotice(null),
    selectTab,
    nextTab,
    prevTab,
    closeTab: closeTabById,
    closeActiveTab,
    recordResponseSummary,
    openRequest,
    openDraft,
    newRequest,
    save,
    saveAs,
    restore,
    loadTheirs,
    keepMine,
    detach,
    patchOpened,
  };
}
