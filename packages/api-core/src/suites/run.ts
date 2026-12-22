import type { AuthConfig, SuiteDefinition, SuiteStep } from '@bhramastra/api-contracts';
import { checkResponse } from '../assertions/checkResponse.ts';
import { expandDataRows } from './data.ts';
import type { EventSink, ExecuteInput, RawExecutionResult, Transport } from '../runner.ts';

/**
 * Runs a suite: rows in order, steps in order, one request at a time (WB-RUN-03). Pure: everything it touches comes
 * in through ports. The rule that matters most is WB-RUN-04: a write whose connection dropped after its bytes may have
 * left is `unknown`, and nothing here ever sends it again.
 */

export type StepVerdict = 'passed' | 'failed' | 'needs_attention' | 'skipped';
export type RunVerdict = 'passed' | 'failed' | 'needs_attention' | 'cancelled';
export type StepOutcome = 'pending' | 'response' | 'config_error' | 'transport_error' | 'timeout' | 'cancelled' | 'unknown' | 'skipped';

/** What the runner needs from a saved request at the revision a step pins. */
export interface LoadedStep {
  method: string;
  /** The request definition handed to the runner (an `ExecuteInput.definition`). */
  definition: unknown;
  /** The author says a PUT is safe to repeat. Other writes are never repeated. */
  idempotent?: boolean;
  assertions?: readonly unknown[];
  extractions?: readonly unknown[];
  /** Defaults for `{{name}}`, below the environment. */
  variables?: Readonly<Record<string, string>>;
}

export interface StepRecord {
  rowIndex: number;
  step: string;
  attempt: number;
  outcome: StepOutcome;
  status?: number;
  sent: boolean;
  durationMs?: number;
  verdict?: StepVerdict;
  bodyHash?: string;
}
export interface AssertionRecord {
  rowIndex: number; step: string; attempt: number; index: number;
  verdict: 'passed' | 'failed' | 'not_checked'; expected?: unknown; actual?: string;
}
export type RunEventType = 'row_started' | 'step_started' | 'step_sent' | 'step_finished' | 'row_finished' | 'cancel_requested';

/** Where progress goes. The worker persists it; a test collects it. Calls are awaited, so a slow sink slows the run. */
export interface RunSink {
  event(type: RunEventType, data: Record<string, string | number | boolean | null>): Promise<void> | void;
  step(record: StepRecord): Promise<void> | void;
  assertions(records: AssertionRecord[]): Promise<void> | void;
}

/** Tells the runner when the request bytes may have left, as the transport reports it through `onSent`. */
export interface SentProbe {
  /** Called before each send: forget the last send and call `cb` the moment the next one is reported. */
  watch(cb: () => void): void;
  sent(): boolean;
}

export interface SuiteRunnerPorts {
  runner: { executeRaw(input: ExecuteInput, sink: EventSink, signal: AbortSignal): Promise<RawExecutionResult> };
  probe: SentProbe;
  loadStep(step: SuiteStep): Promise<LoadedStep>;
  sink: RunSink;
  clock: { now(): number };
  /** Hashes a response body for comparison; the body itself is never kept. */
  hash?(text: string): string;
  /** Environment values (plain, or secrets by name resolved elsewhere). */
  environment?: Readonly<Record<string, string>>;
  authProfiles?: Readonly<Record<string, AuthConfig>>;
}

/** What earlier attempts of this run already did (from the database). */
export interface ResumeEntry { rowIndex: number; step: string; outcome: StepOutcome; sent: boolean; attempt?: number; verdict?: StepVerdict }

export interface RunSuiteResult { verdict: RunVerdict; cancelSent: boolean | null; unknownSteps: number }

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);
/** Reads repeat safely. PUT does only when the request says so. POST, PATCH, DELETE and anything else never do. */
export function isRepeatSafe(method: string, idempotentFlag = false): boolean {
  const m = method.toUpperCase();
  return SAFE.has(m) || (m === 'PUT' && idempotentFlag);
}

/** Wraps a transport so the runner can see `onSent` as it happens. */
export function createSentTransport(transport: Transport): { transport: Transport; probe: SentProbe } {
  let sent = false;
  let callback: (() => void) | undefined;
  const probe: SentProbe = {
    watch(cb) { sent = false; callback = cb; },
    sent: () => sent,
  };
  return {
    probe,
    transport: {
      capabilities: () => transport.capabilities(),
      send: (request, options) => transport.send(request, {
        ...options,
        onSent: () => {
          options.onSent();
          if (!sent) { sent = true; callback?.(); }
        },
      }),
    },
  };
}

const rank: Record<StepVerdict, number> = { passed: 0, skipped: 0, failed: 1, needs_attention: 2 };
const worse = (a: StepVerdict, b: StepVerdict): StepVerdict => (rank[b] > rank[a] ? b : a);

function sha(text: string, hash?: (t: string) => string): string | undefined {
  return hash ? hash(text) : undefined;
}

export async function runSuite(
  suite: Pick<SuiteDefinition, 'steps' | 'data'>,
  ports: SuiteRunnerPorts,
  signal: AbortSignal,
  resume: readonly ResumeEntry[] = [],
  runId = 'run',
): Promise<RunSuiteResult> {
  const { sink, clock, probe } = ports;
  let overall: StepVerdict = 'passed';
  let cancelled = false;
  let cancelSent: boolean | null = null;
  let unknownSteps = 0;
  const done = new Map(resume.map((r) => [`${r.rowIndex}:${r.step}`, r]));
  let executed = 0;

  for (const row of expandDataRows(suite)) {
    if (signal.aborted) { cancelled = true; break; }
    await sink.event('row_started', { row: row.index });
    const kept: Record<string, string> = {};
    let stopRow = false;

    for (const step of suite.steps) {
      if (signal.aborted) { cancelled = true; break; }
      if (stopRow) {
        await sink.step({ rowIndex: row.index, step: step.id, attempt: 1, outcome: 'skipped', sent: false, verdict: 'skipped' });
        continue;
      }
      const before = done.get(`${row.index}:${step.id}`);
      let attempt = before?.attempt ?? 1;
      const loaded = await ports.loadStep(step);
      const safe = isRepeatSafe(loaded.method, loaded.idempotent);

      if (before && before.outcome !== 'pending') {
        // Finished by an earlier attempt of this run: count it, do not send it again.
        const v: StepVerdict = before.verdict ?? (before.outcome === 'unknown' ? 'needs_attention' : before.outcome === 'response' ? 'passed' : 'failed');
        if (before.outcome === 'unknown') unknownSteps++;
        overall = worse(overall, v);
        if (v !== 'passed' && v !== 'skipped' && step.onFail === 'stop') stopRow = true;
        continue;
      }
      if (before?.outcome === 'pending' && before.sent) {
        // The worker died after the bytes may have left. Never send it again.
        const outcome: StepOutcome = safe ? 'transport_error' : 'unknown';
        const verdict: StepVerdict = safe ? 'failed' : 'needs_attention';
        if (!safe) unknownSteps++;
        await sink.step({ rowIndex: row.index, step: step.id, attempt, outcome, sent: true, verdict });
        await sink.event('step_finished', { row: row.index, step: step.id, outcome, verdict });
        overall = worse(overall, verdict);
        if (step.onFail === 'stop') stopRow = true;
        continue;
      }

      let finalVerdict: StepVerdict = 'failed';
      for (;;) {
        const started = clock.now();
        await sink.step({ rowIndex: row.index, step: step.id, attempt, outcome: 'pending', sent: false });
        await sink.event('step_started', { row: row.index, step: step.id, attempt });
        let marked: Promise<void> = Promise.resolve();
        probe.watch(() => {
          marked = Promise.resolve(sink.step({ rowIndex: row.index, step: step.id, attempt, outcome: 'pending', sent: true }))
            .then(() => sink.event('step_sent', { row: row.index, step: step.id, attempt }));
        });
        executed++;
        const input: ExecuteInput = {
          executionId: `${runId}-${row.index}-${step.id}-${attempt}`,
          definition: loaded.definition,
          compileOptions: {
            scopes: {
              local: { ...kept },
              data: row.variables,
              environment: { ...(loaded.variables ?? {}), ...(ports.environment ?? {}) },
            },
            ...(ports.authProfiles ? { authProfiles: ports.authProfiles } : {}),
          },
        };
        const result = await ports.runner.executeRaw(input, { emit: () => undefined }, signal);
        await marked;
        const sent = probe.sent();
        const durationMs = Math.max(0, clock.now() - started);
        const base = { rowIndex: row.index, step: step.id, attempt, sent, durationMs };

        if (result.outcome === 'response') {
          const raw = result.rawExchange?.response;
          const body = raw?.bodyPreview ?? '';
          const report = checkResponse({
            assertions: [...(loaded.assertions ?? [])],
            extractions: [...(step.extractOverrides ?? loaded.extractions ?? [])],
            response: { status: result.status, headers: raw?.headers ?? [], body, truncated: raw?.bodyTruncated ?? result.truncated, elapsedMs: durationMs },
            resolve: (name) => kept[name] ?? row.variables[name] ?? ports.environment?.[name] ?? loaded.variables?.[name],
          });
          Object.assign(kept, report.variables);
          const verdict: StepVerdict = report.summary.total === 0
            ? (result.status < 400 ? 'passed' : 'failed')
            : report.summary.verdict;
          await sink.assertions(report.results.map((r) => ({
            rowIndex: row.index, step: step.id, attempt, index: r.index, verdict: r.verdict,
            expected: r.spec, ...(r.actual !== undefined ? { actual: r.actual.slice(0, 500) } : {}),
          })));
          const bodyHash = sha(body, ports.hash);
          await sink.step({ ...base, outcome: 'response', status: result.status, verdict, ...(bodyHash ? { bodyHash } : {}) });
          await sink.event('step_finished', { row: row.index, step: step.id, outcome: 'response', status: result.status, verdict });
          finalVerdict = verdict;
          break;
        }

        if (result.outcome === 'cancelled') {
          cancelled = true;
          cancelSent = result.sent;
          await sink.step({ ...base, outcome: 'cancelled', sent: result.sent, verdict: 'needs_attention' });
          await sink.event('step_finished', { row: row.index, step: step.id, outcome: 'cancelled', sent: result.sent });
          finalVerdict = 'skipped';
          break;
        }

        const lost = result.outcome === 'outcome_unknown' || result.outcome === 'timeout' || result.outcome === 'transport_error';
        if (lost && sent && !safe) {
          unknownSteps++;
          await sink.step({ ...base, outcome: 'unknown', verdict: 'needs_attention' });
          await sink.event('step_finished', { row: row.index, step: step.id, outcome: 'unknown', verdict: 'needs_attention' });
          finalVerdict = 'needs_attention';
          break;
        }
        if (lost && !sent && safe && attempt - (before?.attempt ?? 1) < 1) {
          // It never left: a read may be tried once more.
          await sink.step({ ...base, outcome: result.outcome === 'timeout' ? 'timeout' : 'transport_error', verdict: 'failed' });
          attempt++;
          continue;
        }
        const outcome: StepOutcome = result.outcome === 'timeout' ? 'timeout'
          : result.outcome === 'config_error' ? 'config_error' : 'transport_error';
        await sink.step({ ...base, outcome, verdict: 'failed' });
        await sink.event('step_finished', { row: row.index, step: step.id, outcome, verdict: 'failed' });
        finalVerdict = 'failed';
        break;
      }

      overall = worse(overall, finalVerdict);
      if (cancelled) break;
      if ((finalVerdict === 'failed' || finalVerdict === 'needs_attention') && step.onFail === 'stop') stopRow = true;
    }
    await sink.event('row_finished', { row: row.index });
    if (cancelled) break;
  }
  void executed;
  return { verdict: cancelled ? 'cancelled' : overall === 'skipped' ? 'passed' : overall, cancelSent, unknownSteps };
}
