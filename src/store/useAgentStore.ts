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
import type { SsoProvider } from '../agent/sso';
import { createTabBridge, ensureAgentScript } from '../agent/tabBridge';
import { type DiagnosticsReport } from '../agent/diagnostics';
import { attachDiagnostics, type DiagnosticsSession } from '../agent/diagnosticsSession';
import { closeTestWindow, normalizeTargetUrl, openTestWindow, type TestWindow } from '../agent/testWindow';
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
  /** Address of the app to test. The tester opens it in its own window. */
  targetUrl: string;
  /** Single sign-on provider the app uses, or null for a plain login form (or none). */
  sso: SsoProvider | null;
  /** Run in a fresh Incognito window (no cache, cookies or logins). On by default. */
  cleanBrowser: boolean;
  setCleanBrowser: (clean: boolean) => void;
  /** The window the current or last run worked in, until it is closed. */
  testWindow: TestWindow | null;
  goal: string;
  username: string;
  password: string;
  phase: AgentPhase;
  steps: StepRecord[];
  bugs: BugReport[];
  pages: string[];
  approval: ApprovalRequest | null;
  result: RunResult | null;
  /** What the browser reported during the last run, or why it could not. */
  diagnostics: DiagnosticsReport | null;
  /** Steps the recorder captured, so the panel can say how many test steps were produced. */
  recordedActions: number;
  error: string | null;

  hydrate: () => Promise<void>;
  setLevel: (level: TesterLevel) => void;
  setField: (field: 'targetUrl' | 'goal' | 'username' | 'password', value: string) => void;
  setSso: (sso: SsoProvider | null) => void;
  closeWindow: () => Promise<void>;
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
  targetUrl: '',
  sso: null,
  cleanBrowser: true,
  setCleanBrowser: (cleanBrowser) => set({ cleanBrowser }),
  testWindow: null,
  goal: '',
  username: '',
  password: '',
  phase: 'idle',
  steps: [],
  bugs: [],
  pages: [],
  approval: null,
  result: null,
  diagnostics: null,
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
  setSso: (sso) => set({ sso }),

  closeWindow: async () => {
    const win = get().testWindow;
    set({ testWindow: null });
    if (win) await closeTestWindow(win.windowId);
  },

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
    const { level, goal, username, password, phase, targetUrl, sso, cleanBrowser } = get();
    if (phase === 'running') return;
    set({ phase: 'running', steps: [], bugs: [], pages: [], approval: null, result: null, diagnostics: null, recordedActions: 0, error: null });
    controller = new AbortController();
    const session = useSessionStore.getState();
    let recording = false;
    const diag: { current: DiagnosticsSession | null } = { current: null };
    let runFacts: { steps: RunResult['steps']; goal?: string; summary: string } | null = null;
    try {
      const provider = await resolveProvider(level, chromeKeyStore);
      const entryUrl = normalizeTargetUrl(targetUrl);
      if (session.session?.status === 'recording' || session.session?.status === 'paused') {
        throw new Error('A recording is already running. Stop it in Record first, then start the AI tester.');
      }
      // A fresh Chrome window per run: the tester's own tabs are never driven or recorded.
      await get().closeWindow();
      const tab = await openTestWindow(entryUrl, chrome, {
        clean: cleanBrowser,
        // The debugger is attached to the blank window before the app loads, so its first request is seen too.
        beforeLoad: async (tabId) => {
          diag.current = await attachDiagnostics(tabId, { secrets: [username, password], pageUrl: entryUrl });
        },
      });
      set({ testWindow: tab });
      await ensureAgentScript(tab.tabId);
      // The recorder watches the agent exactly like a person, so a recording is what turns its clicks into a test case.
      await session.startRecording(tab.tabId);
      if (useSessionStore.getState().session?.status !== 'recording') {
        throw new Error(useSessionStore.getState().error ?? 'Choose an environment in Record first, then start the AI tester.');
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
          page: createTabBridge(tab.tabId),
          onEvent,
          browserSignals: () => diag.current?.collector?.signals() ?? [],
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
        { level, goal: goal.trim() || undefined, secrets, scopeOrigin: new URL(entryUrl).origin, sso: sso ?? undefined, signal: controller.signal }
      );
      set({ result, phase: 'finished' });
      runFacts = { steps: result.steps, goal: goal.trim() || undefined, summary: result.summary };
    } catch (e) {
      set({ phase: 'idle', error: message(e, 'The AI tester could not start.') });
      await get().closeWindow();
    } finally {
      controller = null;
      if (diag.current) set({ diagnostics: diag.current.report() });
      await diag.current?.detach();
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

  reset: () => set({ phase: 'idle', steps: [], bugs: [], pages: [], result: null, diagnostics: null, error: null, recordedActions: 0 }),
}));
