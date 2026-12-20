import { create } from 'zustand';
import {
  isLiveChromeExtensionRuntime,
  liveSessionService,
} from '../services/liveSessionService';
import { mockSessionService } from '../services/mockSessionService';
import type { SessionService } from '../services/sessionService';
import {
  loadCurrentPage,
  loadCustomEnvironments,
  loadLastTargetId,
  loadSavedPages,
  saveCurrentPage,
  saveCustomEnvironments,
  saveLastTargetId,
  saveSavedPages,
} from '../services/storageService';
import type { StepVitalsRecord } from '../features/metrics/webVitalsTypes';
import type {
  ActionItem,
  CheckpointItem,
  NewCheckpointInput,
  PickedElement,
  PickedTable,
  RecordingRunSnapshot,
  RecordingSession,
  SessionSnapshot,
  TabId,
  TargetApp,
} from '../types/session';
import { splitRecording } from './splitRecording';
import type { PauseReason } from '../shared/sessionTabs';
import { computeActiveDurationMs } from './timer';
import { notify } from '../shared/confirm';
import { useTestCaseStore } from './useTestCaseStore';
import { useBlockStore } from './useBlockStore';
import { shareTarget } from '../backend/shareTarget';
import { shareEnvironment, sharedEnvironments, sharedPages, sharePage } from '../backend/settingsSync';

let activeService: SessionService = isLiveChromeExtensionRuntime()
  ? liveSessionService
  : mockSessionService;
let unsubscribeStream: (() => void) | null = null;

/** What the panel says when the recorder could not pause, resume or stop: the steps are safe, and what to do next. */
function recorderFailure(action: 'pause' | 'resume' | 'stop', err: unknown): string {
  const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
  const next = reason && action === 'resume' ? '' : action === 'resume' ? 'Try again.' : 'Your steps are still saved. Try again.';
  return `Could not ${action} the recording.${reason} ${next}`.replace(/\s+/g, ' ');
}

/** The recorded tab closed and pausing the recording failed: the person did not press Pause, so say what happened. */
function tabClosedFailure(err: unknown): string {
  const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
  return `The recorded tab was closed, and the recording could not be paused.${reason} Your steps are still saved. Press Pause, or Stop to keep what you have.`.replace(/\s+/g, ' ');
}

/** The recorder paused the recording by itself and pausing failed: say why it was paused. */
function autoPauseFailure(reason: PauseReason, err: unknown): string {
  if (reason === 'tab-closed') return tabClosedFailure(err);
  const detail = err instanceof Error && err.message ? ` ${err.message}` : '';
  return `The browser was closed, and the recording could not be paused.${detail} Your steps are still saved. Press Pause, or Stop to keep what you have.`.replace(/\s+/g, ' ');
}

export function setSessionService(service: SessionService): void {
  activeService = service;
}

interface SessionStoreState {
  targets: TargetApp[];
  selectedTargetId: string | null;
  pages: string[];
  currentPageName: string | null;
  session: RecordingSession | null;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
  stepVitals: StepVitalsRecord[];
  runHistory: RecordingRunSnapshot[];
  activeDurationMs: number;
  activeTab: TabId;
  hydrated: boolean;
  isBusy: boolean;
  error: string | null;
  /** Why the recording is paused when the person did not ask for it: its last tab was closed. */
  pauseReason: PauseReason | null;

  setActiveTab: (tab: TabId) => void;
  hydrate: () => Promise<void>;
  loadRunHistory: () => Promise<void>;
  setVitalsSettleWindowMs: (ms: number) => Promise<void>;
  selectTarget: (targetId: string) => Promise<void>;
  addCustomEnvironment: (name: string) => Promise<TargetApp | null>;
  selectPage: (pageName: string | null) => Promise<void>;
  addPage: (name: string) => Promise<string | null>;
  /** `tabId` records that tab instead of the one the person is looking at. */
  startRecording: (tabId?: number, continuesFrom?: RecordingSession['continuesFrom']) => Promise<void>;
  pauseRecording: (opts?: { reason?: PauseReason }) => Promise<void>;
  resumeRecording: () => Promise<void>;
  /** `stay` keeps the tester on this tab instead of opening the new test case in Review. */
  stopRecording: (opts?: { stay?: boolean }) => Promise<void>;
  /** Stop this recording and carry on in a new one on the same tab (it got too long). */
  splitRecording: () => Promise<void>;
  resetSession: () => Promise<void>;
  deleteAction: (actionId: string) => Promise<void>;
  deleteActions: (actionIds: string[]) => Promise<void>;
  deleteCheckpoint: (checkpointId: string) => Promise<void>;
  clearRunHistory: () => Promise<void>;
  deleteEnvironment: (environmentId: string) => Promise<void>;
  deletePage: (pageName: string) => Promise<void>;
  /** Ids of environments the user added (the only ones that can be removed). */
  customTargetIds: string[];
  /** Environments and pages that come from the open workspace (shared with the team). */
  sharedTargetIds: string[];
  sharedPageNames: string[];
  /** Merge the open workspace's environments and pages into the lists (or drop them when none is open). */
  refreshShared: () => Promise<void>;
  resetAfterWipe: () => Promise<void>;
  loadDemoSession: () => Promise<void>;
  pickElement: () => Promise<PickedElement>;
  pickTable: (options?: { manual?: boolean }) => Promise<PickedTable>;
  addCheckpoint: (input: Omit<NewCheckpointInput, 'sessionId'>) => Promise<void>;
  tickTimer: (now?: number) => void;
  cleanupSubscription: () => void;
}

function attachStreamIfRecording(
  session: RecordingSession | null,
  set: (partial: Partial<SessionStoreState> | ((s: SessionStoreState) => Partial<SessionStoreState>)) => void
): void {
  if (unsubscribeStream) {
    unsubscribeStream();
    unsubscribeStream = null;
  }
  if (!session || session.status !== 'recording') return;

  unsubscribeStream = activeService.subscribeActions(session.id, (update) => {
    const reason = update.pausedReason ?? (update.tabClosed ? 'tab-closed' : null);
    if (reason) {
      // A Pause or Stop already running covers it.
      if (!useSessionStore.getState().isBusy) void useSessionStore.getState().pauseRecording({ reason });
      return;
    }
    set((state) => {
      const at = update.replacesActionId
        ? state.actions.findIndex((a) => a.id === update.replacesActionId)
        : -1;
      const nextActions = !update.action
        ? state.actions
        : at >= 0
          ? state.actions.map((a, i) => (i === at ? update.action! : a))
          : [...state.actions, update.action];
      const nextSession =
        update.gap && state.session
          ? { ...state.session, gaps: [...state.session.gaps, update.gap] }
          : state.session;
      const nextStepVitals = update.stepVitals ?? state.stepVitals;
      return {
        actions: nextActions,
        session: nextSession
          ? { ...nextSession, stepVitals: nextStepVitals }
          : nextSession,
        stepVitals: nextStepVitals,
      };
    });
  });
}

function mergeUniquePages(...lists: Array<readonly string[] | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const raw of list) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

export const useSessionStore = create<SessionStoreState>((set, get) => ({
  targets: [],
  selectedTargetId: null,
  pages: [],
  currentPageName: null,
  session: null,
  actions: [],
  checkpoints: [],
  stepVitals: [],
  runHistory: [],
  customTargetIds: [],
  sharedTargetIds: [],
  sharedPageNames: [],
  activeDurationMs: 0,
  activeTab: 'overview',
  hydrated: false,
  isBusy: false,
  error: null,
  pauseReason: null,

  setActiveTab: (tab) => set({ activeTab: tab }),

  loadRunHistory: async () => {
    const history = activeService.getRunHistory
      ? await activeService.getRunHistory().catch(() => [])
      : [];
    set({ runHistory: history });
  },

  setVitalsSettleWindowMs: async (ms: number) => {
    const { session } = get();
    if (!session || !activeService.updateVitalsSettleWindow) return;
    const snapshot = await activeService.updateVitalsSettleWindow(session.id, ms);
    set({
      session: snapshot.session,
      stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
    });
  },

  hydrate: async () => {
    try {
      const [
        baseTargets,
        customEnvironments,
        lastTargetId,
        savedPages,
        savedCurrentPage,
        snapshot,
        runHistory,
      ] = await Promise.all([
        activeService.getTargets(),
        loadCustomEnvironments(),
        loadLastTargetId(),
        loadSavedPages(),
        loadCurrentPage(),
        activeService.getCurrentSession(),
        activeService.getRunHistory ? activeService.getRunHistory() : Promise.resolve([]),
      ]);

      await Promise.all([useTestCaseStore.getState().loadAll(), useBlockStore.getState().load()]);
      if (snapshot.session) {
        await useTestCaseStore.getState().refreshStale(snapshot.session, snapshot.actions, snapshot.checkpoints);
      }

      const seenIds = new Set(baseTargets.map((t) => t.id));
      const targets = [
        ...baseTargets,
        ...customEnvironments.filter((env) => {
          if (seenIds.has(env.id)) return false;
          seenIds.add(env.id);
          return true;
        }),
      ];

      const resolvedTargetId =
        snapshot.session?.targetId ??
        (lastTargetId && targets.some((t) => t.id === lastTargetId)
          ? lastTargetId
          : null);

      const sessionPages = snapshot.session?.pages;
      const resolvedCurrentPage = snapshot.session
        ? (snapshot.session.currentPageName ?? null)
        : savedCurrentPage;
      const pages = mergeUniquePages(
        savedPages,
        sessionPages,
        resolvedCurrentPage ? [resolvedCurrentPage] : undefined
      );

      set({
        targets,
        selectedTargetId: resolvedTargetId,
        pages,
        currentPageName: resolvedCurrentPage,
        session: snapshot.session,
        actions: snapshot.actions,
        checkpoints: snapshot.checkpoints,
        stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
        runHistory,
        customTargetIds: targets.filter((t) => !baseTargets.some((b) => b.id === t.id)).map((t) => t.id),
        activeDurationMs: computeActiveDurationMs(snapshot.session),
        hydrated: true,
        error: null,
      });

      // After a browser restart a recording with no tab left is marked paused first, so the stream below pauses it.
      if (snapshot.session?.status === 'recording') await activeService.recoverAfterRestart?.(snapshot.session.id);
      attachStreamIfRecording(snapshot.session, set);
      // A recording the recorder paused while the panel was closed still says why.
      if (snapshot.session?.status === 'paused' && activeService.getPauseReason) {
        const pauseReason = await activeService.getPauseReason(snapshot.session.id).catch(() => null);
        set({ pauseReason });
      }
      await get().refreshShared();
    } catch (err) {
      set({
        hydrated: true,
        error: err instanceof Error ? err.message : 'Failed to load session',
      });
    }
  },

  selectTarget: async (targetId: string) => {
    set({ selectedTargetId: targetId, error: null });
    await saveLastTargetId(targetId);
  },

  addCustomEnvironment: async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return null;

    const { targets } = get();
    const existing = targets.find(
      (t) => t.label.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      await get().selectTarget(existing.id);
      return existing;
    }

    const baseSlug =
      trimmed
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'custom';
    let candidateId = baseSlug;
    let suffix = 2;
    while (targets.some((t) => t.id === candidateId)) {
      candidateId = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const newEnv: TargetApp = {
      id: candidateId,
      label: trimmed,
      origin: `${baseSlug}.example.com`,
      entryRoute: '/orders',
    };

    const nextTargets = [...targets, newEnv];
    const shared = Boolean(shareTarget());
    set({
      targets: nextTargets,
      customTargetIds: [...get().customTargetIds, newEnv.id],
      sharedTargetIds: shared ? [...get().sharedTargetIds, newEnv.id] : get().sharedTargetIds,
      selectedTargetId: newEnv.id,
      error: null,
    });

    if (shared) {
      // The team sees it too; only the choice of environment stays on this computer.
      await Promise.all([shareEnvironment(newEnv), saveLastTargetId(newEnv.id)]);
      return newEnv;
    }

    const existingCustom = await loadCustomEnvironments();
    await Promise.all([
      saveCustomEnvironments([
        ...existingCustom.filter((env) => env.id !== newEnv.id),
        newEnv,
      ]),
      saveLastTargetId(newEnv.id),
    ]);

    return newEnv;
  },

  selectPage: async (pageName: string | null) => {
    const normalized = pageName?.trim() || null;
    const { session, pages } = get();
    const nextPages = normalized ? mergeUniquePages(pages, [normalized]) : pages;
    set({
      currentPageName: normalized,
      pages: nextPages,
      error: null,
    });
    await saveCurrentPage(normalized);
    if (
      session &&
      (session.status === 'recording' || session.status === 'paused')
    ) {
      const snapshot = await activeService.setSessionPage(session.id, normalized);
      set({ session: snapshot.session, actions: snapshot.actions });
    }
  },

  addPage: async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return null;

    const { pages } = get();
    const existing = pages.find(
      (p) => p.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      await get().selectPage(existing);
      return existing;
    }

    const nextPages = [...pages, trimmed];
    set({ pages: nextPages });
    if (shareTarget()) {
      set({ sharedPageNames: [...get().sharedPageNames, trimmed] });
      await sharePage(trimmed);
    } else {
      await saveSavedPages(nextPages.filter((p) => !get().sharedPageNames.includes(p)));
    }
    await get().selectPage(trimmed);
    return trimmed;
  },

  startRecording: async (tabId, continuesFrom) => {
    const { targets, selectedTargetId, currentPageName } = get();
    const target = targets.find((t) => t.id === selectedTargetId);
    if (!target) {
      set({ error: 'Select an environment before starting.' });
      return;
    }

    set({ isBusy: true, error: null });
    try {
      const snapshot = await activeService.startSession(
        target,
        currentPageName ?? undefined,
        tabId,
        continuesFrom
      );
      set({
        session: snapshot.session,
        actions: snapshot.actions,
        checkpoints: snapshot.checkpoints,
        stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
        activeDurationMs: computeActiveDurationMs(snapshot.session),
        pauseReason: null,
        isBusy: false,
      });
      attachStreamIfRecording(snapshot.session, set);
    } catch (err) {
      set({
        isBusy: false,
        error: err instanceof Error ? err.message : 'Unable to start recording',
      });
    }
  },

  pauseRecording: async (opts) => {
    const { session } = get();
    if (!session || session.status !== 'recording') return;
    set({ isBusy: true, error: null });
    try {
      const snapshot =
        opts?.reason === 'browser-restarted' && activeService.pauseAfterRestart
          ? await activeService.pauseAfterRestart(session.id)
          : await activeService.pauseSession(session.id);
      attachStreamIfRecording(snapshot.session, set);
      set({
        session: snapshot.session,
        actions: snapshot.actions,
        checkpoints: snapshot.checkpoints,
        stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
        activeDurationMs: computeActiveDurationMs(snapshot.session),
        pauseReason: opts?.reason ?? null,
      });
    } catch (err) {
      set({ error: opts?.reason ? autoPauseFailure(opts.reason, err) : recorderFailure('pause', err) });
    } finally {
      set({ isBusy: false });
    }
  },

  resumeRecording: async () => {
    const { session } = get();
    if (!session || session.status !== 'paused') return;
    set({ isBusy: true, error: null });
    try {
      const snapshot = await activeService.resumeSession(session.id);
      set({
        session: snapshot.session,
        actions: snapshot.actions,
        checkpoints: snapshot.checkpoints,
        stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
        activeDurationMs: computeActiveDurationMs(snapshot.session),
        pauseReason: null,
      });
      attachStreamIfRecording(snapshot.session, set);
    } catch (err) {
      set({ error: recorderFailure('resume', err) });
    } finally {
      set({ isBusy: false });
    }
  },

  stopRecording: async (opts) => {
    const { session } = get();
    if (!session || (session.status !== 'recording' && session.status !== 'paused')) {
      return;
    }
    set({ isBusy: true, error: null });
    let snapshot: SessionSnapshot;
    try {
      snapshot = await activeService.stopSession(session.id);
    } catch (err) {
      set({ isBusy: false, error: recorderFailure('stop', err) });
      return;
    }
    try {
      attachStreamIfRecording(snapshot.session, set);
      const runHistory = activeService.getRunHistory
        ? await activeService.getRunHistory().catch(() => get().runHistory)
        : get().runHistory;
      set({
        session: snapshot.session,
        actions: snapshot.actions,
        checkpoints: snapshot.checkpoints,
        stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
        runHistory,
        activeDurationMs: computeActiveDurationMs(snapshot.session),
        pauseReason: null,
      });
    } finally {
      set({ isBusy: false });
    }
    // Journey is over: turn it into a draft test case and send the user to review it.
    if (snapshot.session && snapshot.actions.length > 0) {
      await useTestCaseStore
        .getState()
        .generate(snapshot.session, snapshot.actions, snapshot.checkpoints);
      if (!opts?.stay) set({ activeTab: 'review' });
      const tc = useTestCaseStore.getState().testCases.find((t) => t.sessionId === snapshot.session?.id);
      if (tc) notify(`Test case drafted: ${tc.steps.length} steps. Fix anything marked, then authorize it.`, 'info');
    }
  },

  splitRecording: async () => {
    await splitRecording({
      session: get().session,
      stop: () => get().stopRecording({ stay: true }),
      start: (tabId, continuesFrom) => get().startRecording(tabId, continuesFrom),
      captureTabId: () => activeService.getCaptureTabId?.() ?? Promise.resolve(undefined),
      titleOf: (sessionId) => useTestCaseStore.getState().testCases.find((t) => t.sessionId === sessionId)?.title,
    });
  },

  resetSession: async () => {
    if (unsubscribeStream) {
      unsubscribeStream();
      unsubscribeStream = null;
    }
    const discarded = get().session?.id;
    await activeService.resetSession();
    if (discarded) await useTestCaseStore.getState().discardDraftFor(discarded);
    set({
      session: null,
      actions: [],
      checkpoints: [],
      stepVitals: [],
      activeDurationMs: 0,
      error: null,
    });
  },

  deleteAction: async (actionId) => {
    if (!activeService.deleteAction) return;
    const snapshot = await activeService.deleteAction(actionId);
    set({
      session: snapshot.session,
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
      stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
    });
  },

  deleteActions: async (actionIds) => {
    if (!activeService.deleteActions || actionIds.length === 0) return;
    const snapshot = await activeService.deleteActions(actionIds);
    set({
      session: snapshot.session,
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
      stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
    });
  },

  deleteCheckpoint: async (checkpointId) => {
    if (!activeService.deleteCheckpoint) return;
    const snapshot = await activeService.deleteCheckpoint(checkpointId);
    set({
      session: snapshot.session,
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
      stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
    });
  },

  clearRunHistory: async () => {
    await activeService.clearRunHistory?.();
    set({ runHistory: [] });
  },

  deleteEnvironment: async (environmentId) => {
    const { targets, customTargetIds, selectedTargetId, sharedTargetIds } = get();
    if (!customTargetIds.includes(environmentId)) return;
    const removed = targets.find((t) => t.id === environmentId);
    const nextTargets = targets.filter((t) => t.id !== environmentId);
    set({
      targets: nextTargets,
      customTargetIds: customTargetIds.filter((id) => id !== environmentId),
      sharedTargetIds: sharedTargetIds.filter((id) => id !== environmentId),
      selectedTargetId: selectedTargetId === environmentId ? null : selectedTargetId,
    });
    if (removed && sharedTargetIds.includes(environmentId)) await shareEnvironment(removed, true);
    const custom = await loadCustomEnvironments();
    await saveCustomEnvironments(custom.filter((env) => env.id !== environmentId));
    if (selectedTargetId === environmentId) await saveLastTargetId(null);
  },

  deletePage: async (pageName) => {
    const { pages, currentPageName, sharedPageNames } = get();
    const nextPages = pages.filter((p) => p !== pageName);
    set({
      pages: nextPages,
      currentPageName: currentPageName === pageName ? null : currentPageName,
      sharedPageNames: sharedPageNames.filter((p) => p !== pageName),
    });
    if (sharedPageNames.includes(pageName)) await sharePage(pageName, true);
    await saveSavedPages(nextPages.filter((p) => !sharedPageNames.includes(p)));
    if (currentPageName === pageName) await get().selectPage(null);
  },

  refreshShared: async () => {
    const workspaceId = shareTarget()?.workspaceId;
    const [envs, names] = workspaceId
      ? await Promise.all([sharedEnvironments(workspaceId), sharedPages(workspaceId)])
      : [[], []];
    const state = get();
    const localTargets = state.targets.filter((t) => !state.sharedTargetIds.includes(t.id));
    const seen = new Set(localTargets.map((t) => t.id));
    const addedTargets = envs.filter((env) => !seen.has(env.id));
    const localPages = state.pages.filter((p) => !state.sharedPageNames.includes(p));
    const lower = new Set(localPages.map((p) => p.toLowerCase()));
    const addedPages = names.filter((name) => !lower.has(name.toLowerCase()));
    const targets = [...localTargets, ...addedTargets];
    const dropped = state.sharedTargetIds.filter((id) => !addedTargets.some((t) => t.id === id));
    set({
      targets,
      sharedTargetIds: addedTargets.map((t) => t.id),
      customTargetIds: [
        ...state.customTargetIds.filter((id) => !dropped.includes(id)),
        ...addedTargets.map((t) => t.id).filter((id) => !state.customTargetIds.includes(id)),
      ],
      selectedTargetId: state.selectedTargetId && targets.some((t) => t.id === state.selectedTargetId) ? state.selectedTargetId : null,
      pages: [...localPages, ...addedPages],
      sharedPageNames: addedPages,
    });
  },

  resetAfterWipe: async () => {
    if (unsubscribeStream) {
      unsubscribeStream();
      unsubscribeStream = null;
    }
    const baseTargets = await activeService.getTargets();
    set({
      targets: baseTargets,
      customTargetIds: [],
      sharedTargetIds: [],
      sharedPageNames: [],
      selectedTargetId: null,
      pages: [],
      currentPageName: null,
      session: null,
      actions: [],
      checkpoints: [],
      stepVitals: [],
      runHistory: [],
      activeDurationMs: 0,
      error: null,
    });
  },

  loadDemoSession: async () => {
    const { targets, selectedTargetId, pages } = get();
    const target =
      targets.find((t) => t.id === selectedTargetId) ?? targets[0];
    const snapshot = await activeService.loadDemoSession(target);
    attachStreamIfRecording(snapshot.session, set);
    if (snapshot.session) {
      await saveLastTargetId(snapshot.session.targetId);
    }
    const runHistory = activeService.getRunHistory
      ? await activeService.getRunHistory().catch(() => [])
      : [];
    set({
      selectedTargetId: snapshot.session?.targetId ?? selectedTargetId,
      pages: mergeUniquePages(pages, snapshot.session?.pages),
      currentPageName: snapshot.session?.currentPageName ?? null,
      session: snapshot.session,
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
      stepVitals: snapshot.stepVitals ?? snapshot.session?.stepVitals ?? [],
      runHistory,
      activeDurationMs: computeActiveDurationMs(snapshot.session),
      error: null,
    });
  },

  pickElement: async () => {
    const { targets, selectedTargetId } = get();
    const target = targets.find((t) => t.id === selectedTargetId);
    return activeService.pickElement(target);
  },

  pickTable: async (options) => activeService.pickTable(options),

  addCheckpoint: async (input) => {
    const { session, currentPageName } = get();
    if (!session) return;
    await activeService.addCheckpoint({
      ...input,
      pageName: input.pageName ?? currentPageName ?? undefined,
      sessionId: session.id,
    });
    const snapshot = await activeService.getCurrentSession();
    set({
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
    });
  },

  tickTimer: (now = Date.now()) => {
    const { session } = get();
    if (!session || session.status !== 'recording') return;
    set({ activeDurationMs: computeActiveDurationMs(session, now) });
  },

  cleanupSubscription: () => {
    if (unsubscribeStream) {
      unsubscribeStream();
      unsubscribeStream = null;
    }
  },
}));
