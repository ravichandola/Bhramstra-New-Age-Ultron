import { create } from 'zustand';
import { mockSessionService } from '../services/mockSessionService';
import type { SessionService } from '../services/sessionService';
import {
  loadLastTargetId,
  saveLastTargetId,
} from '../services/storageService';
import type {
  ActionItem,
  CheckpointItem,
  NewCheckpointInput,
  PickedElement,
  RecordingSession,
  TabId,
  TargetApp,
} from '../types/session';
import { computeActiveDurationMs } from './timer';

let activeService: SessionService = mockSessionService;
let unsubscribeStream: (() => void) | null = null;

export function setSessionService(service: SessionService): void {
  activeService = service;
}

interface SessionStoreState {
  targets: TargetApp[];
  selectedTargetId: string | null;
  session: RecordingSession | null;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
  activeDurationMs: number;
  activeTab: TabId;
  hydrated: boolean;
  isBusy: boolean;
  error: string | null;

  setActiveTab: (tab: TabId) => void;
  hydrate: () => Promise<void>;
  selectTarget: (targetId: string) => Promise<void>;
  startRecording: () => Promise<void>;
  pauseRecording: () => Promise<void>;
  resumeRecording: () => Promise<void>;
  stopRecording: () => Promise<void>;
  resetSession: () => Promise<void>;
  loadDemoSession: () => Promise<void>;
  pickElement: () => Promise<PickedElement>;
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
    set((state) => {
      const nextActions = update.action
        ? [...state.actions, update.action]
        : state.actions;
      const nextSession =
        update.gap && state.session
          ? { ...state.session, gaps: [...state.session.gaps, update.gap] }
          : state.session;
      return {
        actions: nextActions,
        session: nextSession,
      };
    });
  });
}

export const useSessionStore = create<SessionStoreState>((set, get) => ({
  targets: [],
  selectedTargetId: null,
  session: null,
  actions: [],
  checkpoints: [],
  activeDurationMs: 0,
  activeTab: 'overview',
  hydrated: false,
  isBusy: false,
  error: null,

  setActiveTab: (tab) => set({ activeTab: tab }),

  hydrate: async () => {
    try {
      const [targets, lastTargetId, snapshot] = await Promise.all([
        activeService.getTargets(),
        loadLastTargetId(),
        activeService.getCurrentSession(),
      ]);

      const resolvedTargetId =
        snapshot.session?.targetId ??
        (lastTargetId && targets.some((t) => t.id === lastTargetId)
          ? lastTargetId
          : null);

      set({
        targets,
        selectedTargetId: resolvedTargetId,
        session: snapshot.session,
        actions: snapshot.actions,
        checkpoints: snapshot.checkpoints,
        activeDurationMs: computeActiveDurationMs(snapshot.session),
        hydrated: true,
        error: null,
      });

      attachStreamIfRecording(snapshot.session, set);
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

  startRecording: async () => {
    const { targets, selectedTargetId } = get();
    const target = targets.find((t) => t.id === selectedTargetId);
    if (!target) {
      set({ error: 'Select a target before starting.' });
      return;
    }

    set({ isBusy: true, error: null });
    try {
      const snapshot = await activeService.startSession(target);
      set({
        session: snapshot.session,
        actions: snapshot.actions,
        checkpoints: snapshot.checkpoints,
        activeDurationMs: computeActiveDurationMs(snapshot.session),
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

  pauseRecording: async () => {
    const { session } = get();
    if (!session || session.status !== 'recording') return;
    set({ isBusy: true });
    const snapshot = await activeService.pauseSession(session.id);
    attachStreamIfRecording(snapshot.session, set);
    set({
      session: snapshot.session,
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
      activeDurationMs: computeActiveDurationMs(snapshot.session),
      isBusy: false,
    });
  },

  resumeRecording: async () => {
    const { session } = get();
    if (!session || session.status !== 'paused') return;
    set({ isBusy: true });
    const snapshot = await activeService.resumeSession(session.id);
    set({
      session: snapshot.session,
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
      activeDurationMs: computeActiveDurationMs(snapshot.session),
      isBusy: false,
    });
    attachStreamIfRecording(snapshot.session, set);
  },

  stopRecording: async () => {
    const { session } = get();
    if (!session || (session.status !== 'recording' && session.status !== 'paused')) {
      return;
    }
    set({ isBusy: true });
    const snapshot = await activeService.stopSession(session.id);
    attachStreamIfRecording(snapshot.session, set);
    set({
      session: snapshot.session,
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
      activeDurationMs: computeActiveDurationMs(snapshot.session),
      isBusy: false,
    });
  },

  resetSession: async () => {
    if (unsubscribeStream) {
      unsubscribeStream();
      unsubscribeStream = null;
    }
    await activeService.resetSession();
    set({
      session: null,
      actions: [],
      checkpoints: [],
      activeDurationMs: 0,
      error: null,
    });
  },

  loadDemoSession: async () => {
    const { targets, selectedTargetId } = get();
    const target =
      targets.find((t) => t.id === selectedTargetId) ?? targets[0];
    const snapshot = await activeService.loadDemoSession(target);
    attachStreamIfRecording(snapshot.session, set);
    if (snapshot.session) {
      await saveLastTargetId(snapshot.session.targetId);
    }
    set({
      selectedTargetId: snapshot.session?.targetId ?? selectedTargetId,
      session: snapshot.session,
      actions: snapshot.actions,
      checkpoints: snapshot.checkpoints,
      activeDurationMs: computeActiveDurationMs(snapshot.session),
      error: null,
    });
  },

  pickElement: async () => {
    const { targets, selectedTargetId } = get();
    const target = targets.find((t) => t.id === selectedTargetId);
    return activeService.pickElement(target);
  },

  addCheckpoint: async (input) => {
    const { session } = get();
    if (!session) return;
    await activeService.addCheckpoint({
      ...input,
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
