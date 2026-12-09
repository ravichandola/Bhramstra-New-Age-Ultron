import { create } from 'zustand';
import { type AgentLlmConfig, chromeKeyStore, connectApiKey, resolveProvider, type TesterLevel } from '../agent/llm/connection';
import type { CloudProviderId } from '../agent/llm/detectKey';
import {
  type ApprovalDecision,
  type ApprovalRequest,
  type BugReport,
  type RunEvent,
  type RunResult,
  runAgent,
  type StepRecord,
} from '../agent/runner';
import { createTabBridge, ensureAgentScript } from '../agent/tabBridge';
import type { AgentSecrets } from '../agent/types';
import { useTestCaseStore } from './useTestCaseStore';
import { useSessionStore } from './useSessionStore';

export type AgentPhase = 'idle' | 'running' | 'finished';

interface AgentState {
  /** Which half of the Scan tab is showing. Kept here so it survives leaving the tab. */
  view: 'audit' | 'ai';
  setView: (view: 'audit' | 'ai') => void;
  level: TesterLevel;
  keyConfig: AgentLlmConfig | null;
  keyBusy: boolean;
  goal: string;
  username: string;
  password: string;
  phase: AgentPhase;
  steps: StepRecord[];
  bugs: BugReport[];
  pages: string[];
  approval: ApprovalRequest | null;
  result: RunResult | null;
  /** Steps the recorder captured, so the panel can say how many test steps were produced. */
  recordedActions: number;
  error: string | null;

  hydrate: () => Promise<void>;
  setLevel: (level: TesterLevel) => void;
  setField: (field: 'goal' | 'username' | 'password', value: string) => void;
  connectKey: (rawKey: string, forceProvider?: CloudProviderId) => Promise<boolean>;
  forgetKey: () => Promise<void>;
  start: () => Promise<void>;
  stop: () => void;
  decideApproval: (decision: ApprovalDecision) => void;
  reset: () => void;
}

let controller: AbortController | null = null;
let resolveApproval: ((d: ApprovalDecision) => void) | null = null;

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export const useAgentStore = create<AgentState>((set, get) => ({
  view: 'audit',
  setView: (view) => set({ view }),
  level: 'experienced',
  keyConfig: null,
  keyBusy: false,
  goal: '',
  username: '',
  password: '',
  phase: 'idle',
  steps: [],
  bugs: [],
  pages: [],
  approval: null,
  result: null,
  recordedActions: 0,
  error: null,

  hydrate: async () => {
    try {
      set({ keyConfig: await chromeKeyStore.get() });
    } catch {
      set({ keyConfig: null });
    }
  },

  setLevel: (level) => set({ level, error: null }),
  setField: (field, value) => set({ [field]: value } as Pick<AgentState, typeof field>),

  connectKey: async (rawKey, forceProvider) => {
    set({ keyBusy: true, error: null });
    try {
      set({ keyConfig: await connectApiKey(rawKey, chromeKeyStore, { forceProvider }), keyBusy: false });
      return true;
    } catch (e) {
      set({ keyBusy: false, error: message(e, 'Could not verify this key.') });
      return false;
    }
  },

  forgetKey: async () => {
    await chromeKeyStore.clear();
    set({ keyConfig: null });
  },

  start: async () => {
    const { level, goal, username, password, phase } = get();
    if (phase === 'running') return;
    set({ phase: 'running', steps: [], bugs: [], pages: [], approval: null, result: null, recordedActions: 0, error: null });
    controller = new AbortController();
    const session = useSessionStore.getState();
    let recording = false;
    let runFacts: { steps: RunResult['steps']; goal?: string; summary: string } | null = null;
    try {
      const provider = await resolveProvider(level, chromeKeyStore);
      const isWeb = (t?: chrome.tabs.Tab) => Boolean(t?.id && t.url && /^https?:/.test(t.url));
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      // The panel can itself be a tab (or the active tab may be a chrome:// page), so fall back to any web tab here.
      const tab = isWeb(active) ? active : (await chrome.tabs.query({ currentWindow: true })).find(isWeb);
      if (!tab?.id || !tab.url) throw new Error('Open the http(s) page you want to test, then start.');
      await ensureAgentScript(tab.id);
      // The recorder watches the agent exactly like a person, so a recording is what turns its clicks into a test case.
      if (session.session?.status !== 'recording') {
        await session.startRecording();
        if (useSessionStore.getState().session?.status !== 'recording') {
          throw new Error(useSessionStore.getState().error ?? 'Choose an environment in Record first, then start the AI tester.');
        }
      }
      recording = true;
      const secrets: AgentSecrets = {
        username: username || undefined,
        password: password || undefined,
      };
      const onEvent = (e: RunEvent) => {
        if (e.type === 'step') set((s) => ({ steps: [...s.steps, e.step] }));
        else if (e.type === 'bug') set((s) => ({ bugs: [...s.bugs, e.bug] }));
        else if (e.type === 'page') set((s) => ({ pages: [...s.pages, e.url] }));
        else if (e.type === 'approval-needed') set({ approval: e.request });
      };
      const result = await runAgent(
        {
          provider,
          page: createTabBridge(tab.id),
          onEvent,
          askApproval: (request, signal) =>
            new Promise<ApprovalDecision>((resolve) => {
              resolveApproval = resolve;
              signal?.addEventListener('abort', () => resolve('skip'), { once: true });
              set({ approval: request });
            }).finally(() => {
              resolveApproval = null;
              set({ approval: null });
            }),
        },
        { level, goal: goal.trim() || undefined, secrets, scopeOrigin: new URL(tab.url).origin, signal: controller.signal }
      );
      set({ result, phase: 'finished' });
      runFacts = { steps: result.steps, goal: goal.trim() || undefined, summary: result.summary };
    } catch (e) {
      set({ phase: 'idle', error: message(e, 'The AI tester could not start.') });
    } finally {
      controller = null;
      if (recording) {
        // Stopping the recording drafts the test case and opens Review.
        await useSessionStore.getState().stopRecording().catch(() => undefined);
        // stopRecording jumps to Review. Stay here so the tester sees the log and bugs; the summary links to the draft.
        useSessionStore.getState().setActiveTab('scan');
        const after = useSessionStore.getState();
        set({ recordedActions: after.actions.length });
        if (runFacts && after.session) {
          await useTestCaseStore.getState().applyAgentRun(after.session.id, runFacts.steps, runFacts).catch(() => undefined);
        }
      }
      set({ password: '' });
    }
  },

  stop: () => {
    controller?.abort();
    resolveApproval?.('skip');
  },

  decideApproval: (decision) => resolveApproval?.(decision),

  reset: () => set({ phase: 'idle', steps: [], bugs: [], pages: [], result: null, error: null, recordedActions: 0 }),
}));
