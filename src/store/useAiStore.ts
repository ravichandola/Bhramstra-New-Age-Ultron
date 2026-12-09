import { create } from 'zustand';
import { chromePromptProvider } from '../ai/chromePromptProvider';
import { explainCleanup, type CleanupItem } from '../ai/cleanupExplainer';
import { draftBugReport } from '../ai/bugReportDrafter';
import { suggestVariableNames } from '../ai/variableNamer';
import { summarizeSession } from '../ai/sessionSummarizer';
import { applyAiLabels, labelSteps, type AiLabelMap, type LabelableAction } from '../ai/stepLabeler';
import type { AiAvailability, AiProvider } from '../ai/types';
import type { BugDraft, BugFacts } from '../bugreport/report';
import type { DetectedVariable, VariableNameOverrides } from '../testdata/plan';
import type { CheckpointItem, RecordingSession, SessionAiSummary } from '../types/session';

let provider: AiProvider = chromePromptProvider;

/** Swap the model backend (tests, or a cloud provider later) without touching UI or feature logic. */
export function setAiProvider(next: AiProvider): void {
  provider = next;
}

export type AiTask = 'labels' | 'summary' | 'names' | 'bug' | 'cleanup';
export type AiStatus = 'idle' | 'downloading' | 'working' | 'error';
export interface StoredAiSummary {
  sessionId: string;
  value: SessionAiSummary;
}

interface AiState {
  availability: AiAvailability | 'checking';
  status: AiStatus;
  /** The feature currently running (or that last failed). */
  task: AiTask | null;
  /** 0..1 while downloading the model, or while a task reports batches. */
  progress: number;
  error: string | null;
  labels: AiLabelMap;
  summary: StoredAiSummary | null;
  /** AI-suggested test-data variable names, keyed by DetectedVariable.key. */
  variableNames: VariableNameOverrides;
  /** AI-worded bug report drafts, keyed by BugFailure.id. */
  bugDrafts: Record<string, BugDraft>;
  /** AI-worded cleanup reasons, keyed by CleanupSuggestion.id. */
  cleanupReasons: Record<string, string>;
  refreshAvailability: () => Promise<void>;
  generateLabels: (actions: readonly LabelableAction[]) => Promise<void>;
  generateSummary: (
    session: RecordingSession,
    actions: readonly (LabelableAction & { aiLabel?: string })[],
    checkpoints: readonly CheckpointItem[]
  ) => Promise<void>;
  generateVariableNames: (variables: readonly Pick<DetectedVariable, 'key' | 'kind' | 'fieldLabel'>[]) => Promise<void>;
  generateBugDraft: (failureId: string, facts: BugFacts) => Promise<void>;
  generateCleanupReasons: (items: readonly CleanupItem[]) => Promise<void>;
  editSummary: (sessionId: string, value: SessionAiSummary) => void;
  clearLabels: () => void;
  clearSummary: () => void;
  clearVariableNames: () => void;
  clearBugDraft: (failureId: string) => void;
  clearCleanupReasons: () => void;
}

const isBusy = (status: AiStatus) => status === 'downloading' || status === 'working';
const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : 'The on-device AI request failed.');

export const useAiStore = create<AiState>((set, get) => {
  /** Single path for every AI feature: busy guard, model download, status/progress and error handling. */
  async function runTask(task: AiTask, work: () => Promise<void>): Promise<void> {
    if (isBusy(get().status)) return;
    set({ task, error: null, progress: 0 });
    try {
      if (get().availability !== 'available') {
        set({ status: 'downloading' });
        await provider.prepare((progress) => set({ progress }));
        await get().refreshAvailability();
        if (get().availability !== 'available') throw new Error('The on-device model is not ready yet.');
      }
      set({ status: 'working', progress: 0 });
      await work();
      set({ status: 'idle', progress: 1 });
    } catch (error) {
      set({ status: 'error', error: messageOf(error) });
    }
  }

  return {
    availability: 'checking',
    status: 'idle',
    task: null,
    progress: 0,
    error: null,
    labels: {},
    summary: null,
    variableNames: {},
    bugDrafts: {},
    cleanupReasons: {},

    async refreshAvailability() {
      set({ availability: await provider.availability() });
    },

    generateLabels: (actions) =>
      runTask('labels', async () => {
        const fresh = await labelSteps({
          provider,
          actions,
          cache: get().labels,
          onProgress: (done, total) => set({ progress: done / total }),
        });
        set((state) => ({ labels: { ...state.labels, ...fresh } }));
      }),

    generateSummary: (session, actions, checkpoints) =>
      runTask('summary', async () => {
        // Use polished step names when they exist: they read better and are already redacted.
        const value = await summarizeSession({ provider, session, actions: applyAiLabels(actions, get().labels), checkpoints });
        set({ summary: { sessionId: session.id, value } });
      }),

    generateVariableNames: (variables) =>
      runTask('names', async () => {
        const names = await suggestVariableNames(provider, variables);
        set((state) => ({ variableNames: { ...state.variableNames, ...names } }));
      }),

    generateBugDraft: (failureId, facts) =>
      runTask('bug', async () => {
        const draft = await draftBugReport(provider, facts);
        set((state) => ({ bugDrafts: { ...state.bugDrafts, [failureId]: draft } }));
      }),

    generateCleanupReasons: (items) =>
      runTask('cleanup', async () => {
        const reasons = await explainCleanup(provider, items);
        set((state) => ({ cleanupReasons: { ...state.cleanupReasons, ...reasons } }));
      }),

    editSummary: (sessionId, value) => set({ summary: { sessionId, value } }),
    clearLabels: () => set({ labels: {}, status: 'idle', progress: 0, error: null }),
    clearSummary: () => set({ summary: null, status: 'idle', progress: 0, error: null }),
    clearBugDraft: (failureId) =>
      set((state) => {
        const { [failureId]: _removed, ...rest } = state.bugDrafts;
        return { bugDrafts: rest, status: 'idle', progress: 0, error: null };
      }),
    clearCleanupReasons: () => set({ cleanupReasons: {}, status: 'idle', progress: 0, error: null }),
    clearVariableNames: () => set({ variableNames: {}, status: 'idle', progress: 0, error: null }),
  };
});
