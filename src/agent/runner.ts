import type { AiProvider } from '../ai/types';
import { AgentLlmError } from './llm/errors';
import type { TesterLevel } from './llm/connection';
import { type PromptSize, type StepLogLine, stepPrompt, systemPrompt } from './playbook';
import { humanStep, whatChanged } from './humanize';
import { isInScope } from './safety';
import { type SsoProvider, ssoOrigins } from './sso';
import { validateAction } from './validateAction';
import {
  AGENT_ACTION_SCHEMA,
  AGENT_ACTION_SCHEMA_SIMPLE,
  type ActionResult,
  type AgentAction,
  type AgentSecrets,
  type BugSeverity,
  type PageObservation,
} from './types';

/** The agent's hands and eyes. In the extension this is a tab; in tests it is a fake page. */
export interface PageBridge {
  observe(opts: { secrets?: AgentSecrets; maxElements: number }): Promise<PageObservation>;
  act(
    action: AgentAction,
    opts: { secrets?: AgentSecrets; scopeOrigin: string; extraOrigins?: string[]; approvedRiskyIds: number[] }
  ): Promise<ActionResult>;
}

export interface ApprovalRequest {
  elementId: number;
  name: string;
  reason: string;
  url: string;
}
export type ApprovalDecision = 'allow' | 'skip';

export interface BugReport {
  id: string;
  title: string;
  expected: string;
  severity: BugSeverity;
  url: string;
  step: number;
  thought: string;
  /** What was on screen when it was reported. */
  evidence: string[];
}

export interface StepRecord {
  n: number;
  url: string;
  action: AgentAction;
  /** Human-readable form, e.g. `click [3] "Log in"`. */
  label: string;
  result: ActionResult;
  /** The step as a person would write it in a test case, e.g. `Click the "Play" button in "Intro to Rust"`. Null for non-page steps. */
  describe: string | null;
  /** What visibly changed after the step, e.g. `Message "Saved" is shown`. Filled in once the next page look is done. */
  seen: string[];
  /** The control's own words, used to pair this step with the recorded action. */
  targetName: string | null;
}

export type RunStatus = 'completed' | 'stopped' | 'budget' | 'stuck' | 'error';

export interface RunResult {
  status: RunStatus;
  summary: string;
  steps: StepRecord[];
  bugs: BugReport[];
  /** Controls the tester declined, so they were not used. */
  skipped: string[];
  pagesVisited: string[];
  /** Rough size of what was sent to the model, for a cost hint. */
  approxTokens: number;
}

export type RunEvent =
  | { type: 'step'; step: StepRecord }
  | { type: 'bug'; bug: BugReport }
  | { type: 'approval-needed'; request: ApprovalRequest }
  | { type: 'page'; url: string }
  | { type: 'finished'; result: RunResult };

export interface RunDeps {
  provider: AiProvider;
  page: PageBridge;
  askApproval(request: ApprovalRequest, signal?: AbortSignal): Promise<ApprovalDecision>;
  onEvent?(event: RunEvent): void;
  /** New browser problems (console errors, failed requests...) since the last call. Shown to the model and kept as bug evidence. */
  browserSignals?(): string[];
  sleep?(ms: number, signal?: AbortSignal): Promise<void>;
  now?(): number;
}

export interface RunConfig {
  level: TesterLevel;
  goal?: string;
  secrets?: AgentSecrets;
  scopeOrigin: string;
  /** How the app signs in. Adds the provider's origins to the scope and teaches the model its sign-in pages. */
  sso?: SsoProvider;
  maxSteps?: number;
  maxMinutes?: number;
  signal?: AbortSignal;
}

const LEVEL = {
  junior: { history: 3, elements: 30, perPage: 8, maxSteps: 30 },
  experienced: { history: 12, elements: 60, perPage: 25, maxSteps: 60 },
} as const;

const MAX_INVALID_IN_A_ROW = 3;
const REPEAT_NUDGE_AT = 3;
const REPEAT_STOP_AT = 5;
const SETTLE_MS = 400;

const realSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

class Fatal extends Error {}

function pageKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const SYNTHETIC = (partial: Partial<AgentAction> & Pick<AgentAction, 'type'>): AgentAction => ({
  thought: '',
  id: null,
  text: null,
  expected: null,
  severity: null,
  ...partial,
});

export async function runAgent(deps: RunDeps, config: RunConfig): Promise<RunResult> {
  const { provider, page } = deps;
  const sleep = deps.sleep ?? realSleep;
  const now = deps.now ?? Date.now;
  const limits = LEVEL[config.level];
  const maxSteps = config.maxSteps ?? limits.maxSteps;
  const deadline = now() + (config.maxMinutes ?? 15) * 60_000;
  const { signal } = config;
  const emit = (e: RunEvent) => deps.onEvent?.(e);
  const extraOrigins = config.sso ? ssoOrigins(config.sso) : [];
  const inScope = (url: string) => isInScope(url, config.scopeOrigin, undefined, extraOrigins);

  const steps: StepRecord[] = [];
  const bugs: BugReport[] = [];
  const skipped: string[] = [];
  /** Browser problems the model has been shown, kept so a bug report can cite them. */
  const recentSignals: string[] = [];
  const visited = new Set<string>();
  let approxChars = 0;
  let currentPage = '';
  let pageSteps = 0;
  let lastKey = '';
  let repeats = 0;
  let invalidInARow = 0;
  /** The latest reason a model answer was rejected, so a failed run can say why instead of only that it failed. */
  let lastProblem = '';
  let nudge: string | undefined;
  let summary = '';
  /** The last page step and the page as it looked when taken, so the next look can say what changed. */
  const prev: { step: StepRecord | null; obs: PageObservation | null } = { step: null, obs: null };

  const finish = (status: RunStatus, text: string): RunResult => {
    const result: RunResult = {
      status,
      summary: text,
      steps,
      bugs,
      skipped,
      pagesVisited: [...visited],
      approxTokens: Math.round(approxChars / 4),
    };
    emit({ type: 'finished', result });
    return result;
  };

  const observe = async (): Promise<PageObservation> => {
    let lastError = 'Could not read the page.';
    for (let attempt = 0; attempt < 4; attempt++) {
      if (signal?.aborted) throw new Fatal('stopped');
      try {
        return await page.observe({ secrets: config.secrets, maxElements: limits.elements });
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
        // A page that is still loading (or just navigated) is not ready for the content script yet.
        await sleep(600, signal);
      }
    }
    throw new Fatal(`The page could not be read: ${lastError}`);
  };

  const decide = async (obs: PageObservation): Promise<AgentAction> => {
    const recent: StepLogLine[] = steps.slice(-limits.history).map((s) => ({
      n: s.n,
      summary: `${s.label} -> ${s.result.message}`,
    }));
    const pendingNudge = nudge;
    const signalsNow = deps.browserSignals?.() ?? [];
    for (const line of signalsNow) if (recentSignals.length < 20) recentSignals.push(line);
    const build = (size: PromptSize) => stepPrompt({
      goal: config.goal,
      secrets: config.secrets,
      sso: config.sso,
      observation: obs,
      recent,
      bugTitles: bugs.map((b) => b.title),
      skipped,
      stepsLeft: maxSteps - steps.length,
      nudge: pendingNudge,
      browserSignals: signalsNow,
      size,
    });
    nudge = undefined;

    let hint = '';
    const schema = (config.level === 'junior' ? AGENT_ACTION_SCHEMA_SIMPLE : AGENT_ACTION_SCHEMA) as unknown as Record<string, unknown>;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw new Fatal('stopped');
      // The small on-device model gets a short page description, and an even shorter one on the second try.
      const size: PromptSize = config.level === 'junior' ? (attempt === 0 ? 'compact' : 'tiny') : 'full';
      const base = build(size);
      const prompt = hint ? `${base}\n\nYour last answer was unusable: ${hint} Try again.` : base;
      const system = systemPrompt(config.level);
      approxChars += system.length + prompt.length;
      let raw: unknown;
      try {
        raw = await provider.generateJson({ system, prompt, schema, signal });
      } catch (err) {
        if (signal?.aborted) throw new Fatal('stopped');
        if (err instanceof AgentLlmError) {
          if (err.kind === 'bad-output') {
            hint = err.message;
            lastProblem = hint;
            continue;
          }
          if (err.kind === 'rate-limit' || err.kind === 'server' || err.kind === 'network') {
            await sleep(2500, signal);
            try {
              raw = await provider.generateJson({ system, prompt, schema, signal });
            } catch (retryErr) {
              throw new Fatal(retryErr instanceof Error ? retryErr.message : err.message);
            }
          } else {
            throw new Fatal(err.message);
          }
        } else if (err instanceof SyntaxError) {
          hint = 'It was not valid JSON.';
          lastProblem = hint;
          continue;
        } else if (err instanceof Error && err.name === 'QuotaExceededError' && attempt === 0) {
          // The page description was too big for the on-device window. The next attempt sends a much smaller one.
          hint = '';
          lastProblem = 'the page was too large for the on-device model';
          continue;
        } else {
          throw new Fatal(err instanceof Error ? err.message : 'The AI model failed.');
        }
      }
      approxChars += JSON.stringify(raw ?? '').length;
      try {
        return validateAction(raw);
      } catch (err) {
        hint = err instanceof Error ? err.message : 'Wrong shape.';
        lastProblem = hint;
      }
    }
    throw new Error('invalid');
  };

  const labelFor = (action: AgentAction, obs: PageObservation): string => {
    const el = action.id !== null ? obs.elements.find((e) => e.id === action.id) : undefined;
    const target = action.id !== null ? ` [${action.id}]${el ? ` ${JSON.stringify(el.name)}` : ''}` : '';
    const text = action.text !== null && action.type !== 'report_bug' ? ` ${JSON.stringify(action.text.slice(0, 40))}` : '';
    return `${action.type}${target}${text}`;
  };

  const record = (action: AgentAction, obs: PageObservation, result: ActionResult, label?: string) => {
    const el = action.id !== null ? obs.elements.find((e) => e.id === action.id) : undefined;
    const step: StepRecord = {
      n: steps.length + 1,
      url: obs.url,
      action,
      label: label ?? labelFor(action, obs),
      result,
      describe: result.ok ? humanStep(action, el, config.secrets) : null,
      seen: [],
      targetName: el?.name || null,
    };
    prev.obs = obs;
    prev.step = step.describe ? step : null;
    steps.push(step);
    emit({ type: 'step', step });
    return step;
  };

  const act = async (action: AgentAction, obs: PageObservation): Promise<ActionResult> => {
    const opts = { secrets: config.secrets, scopeOrigin: config.scopeOrigin, extraOrigins };
    let result = await page.act(action, { ...opts, approvedRiskyIds: [] });
    if (result.status !== 'blocked-risky' || action.id === null) return result;

    const el = obs.elements.find((e) => e.id === action.id);
    const request: ApprovalRequest = {
      elementId: action.id,
      name: el?.name ?? `element ${action.id}`,
      reason: el?.risky ?? 'looks risky',
      url: obs.url,
    };
    emit({ type: 'approval-needed', request });
    const decision = await deps.askApproval(request, signal);
    if (decision === 'allow' && !signal?.aborted) {
      result = await page.act(action, { ...opts, approvedRiskyIds: [action.id] });
      return { ...result, message: `Tester approved. ${result.message}` };
    }
    skipped.push(request.name);
    return { ok: false, status: 'blocked-risky', message: `The tester said no to "${request.name}". It was not used.` };
  };

  const reportBug = (action: AgentAction, obs: PageObservation) => {
    const title = (action.text ?? '').trim().slice(0, 120);
    if (!title || bugs.some((b) => norm(b.title) === norm(title))) return false;
    const bug: BugReport = {
      id: `bug-${bugs.length + 1}`,
      title,
      expected: action.expected ?? '',
      severity: action.severity ?? 'medium',
      url: obs.url,
      step: steps.length + 1,
      thought: action.thought,
      evidence: [...obs.messages, ...steps.slice(-2).map((s) => `${s.label}: ${s.result.message}`), ...recentSignals.slice(-3)],
    };
    bugs.push(bug);
    emit({ type: 'bug', bug });
    return true;
  };

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      if (signal?.aborted) return finish('stopped', 'Stopped by the tester.');
      if (steps.length >= maxSteps) return finish('budget', summary || `Reached the limit of ${maxSteps} steps.`);
      if (now() > deadline) return finish('budget', summary || `Reached the time limit of ${config.maxMinutes ?? 15} minutes.`);

      const obs = await observe();
      if (prev.step && prev.obs) {
        prev.step.seen = whatChanged(prev.obs, obs);
        prev.step = null;
      }
      const key = pageKey(obs.url);
      if (key !== currentPage) {
        currentPage = key;
        pageSteps = 0;
        if (!visited.has(key)) emit({ type: 'page', url: obs.url });
        visited.add(key);
      }
      if (!inScope(obs.url)) {
        return finish('stopped', 'The page left the site under test, so the run stopped.');
      }

      // Page-by-page: when a page has had its share of steps, move on instead of circling it.
      if (pageSteps >= limits.perPage) {
        const next = obs.elements.find(
          (e) => e.href && !e.risky && isInScope(e.href, config.scopeOrigin) && !visited.has(pageKey(e.href))
        );
        if (!next) return finish('completed', summary || 'Covered every page that could be reached from here.');
        const move = SYNTHETIC({ type: 'click', id: next.id, thought: 'This page has had enough attention; moving to a page not yet seen.' });
        const result = await act(move, obs);
        record(move, obs, result, `move on: ${labelFor(move, obs)}`);
        pageSteps = 0;
        await sleep(SETTLE_MS * 2, signal);
        continue;
      }

      let action: AgentAction;
      try {
        action = await decide(obs);
        invalidInARow = 0;
      } catch (err) {
        if (err instanceof Fatal) {
          return err.message === 'stopped' ? finish('stopped', 'Stopped by the tester.') : finish('error', err.message);
        }
        invalidInARow++;
        if (invalidInARow >= MAX_INVALID_IN_A_ROW) {
          return finish('error', `The AI model kept giving unusable answers${lastProblem ? ` (last problem: ${lastProblem})` : ''}. Try the other tester level or a different model.`);
        }
        nudge = 'Your previous answers could not be used. Answer with a single valid step.';
        await sleep(300, signal);
        continue;
      }

      const sig = `${action.type}|${action.id}|${action.text}|${key}`;
      repeats = sig === lastKey ? repeats + 1 : 1;
      lastKey = sig;
      if (repeats >= REPEAT_STOP_AT) {
        return finish('stuck', 'The agent kept repeating the same step with no progress.');
      }
      if (repeats >= REPEAT_NUDGE_AT) nudge = 'You are repeating the same step and nothing changes. Try something different or move on.';

      if (action.type === 'done') {
        summary = action.text?.trim() || summary || 'The agent finished testing.';
        record(action, obs, { ok: true, status: 'noop', message: summary });
        return finish('completed', summary);
      }

      if (action.type === 'report_bug') {
        const added = reportBug(action, obs);
        record(action, obs, {
          ok: added,
          status: 'noop',
          message: added ? `Bug recorded: ${action.text}` : 'Already reported, ignored.',
        });
        pageSteps++;
        continue;
      }

      if (action.type === 'wait') {
        record(action, obs, { ok: true, status: 'noop', message: 'Waited for the page.' });
        pageSteps++;
        await sleep(1000, signal);
        continue;
      }

      const result = await act(action, obs);
      record(action, obs, result);
      pageSteps++;
      await sleep(action.type === 'navigate' ? SETTLE_MS * 2 : SETTLE_MS, signal);
    }
  } catch (err) {
    if (err instanceof Fatal) {
      return err.message === 'stopped' ? finish('stopped', 'Stopped by the tester.') : finish('error', err.message);
    }
    return finish('error', err instanceof Error ? err.message : 'The run failed unexpectedly.');
  }
}
