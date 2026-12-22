import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { channelOptions } from './browserChannel.ts';
import { MAX_RECORDING_ITEMS, RUN_TIMEOUTS, runBudgetMs } from '../../src/regression/limits.ts';
import { buildPlaywrightSpec } from '../../src/services/exportService.ts';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../src/types/session.ts';

export interface ReplayRequest {
  session: RecordingSession;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
}

export interface ReplayStepResult {
  title: string;
  status: 'passed' | 'failed' | 'skipped';
}

export interface ReplayResult {
  passed: boolean;
  durationMs: number;
  steps: ReplayStepResult[];
  error?: string;
  /** Set by the panel's worker when the replay ran as a background job. */
  jobId?: string;
}

/** What the process gets beyond the test's own budget, for starting the browser and writing the report. */
export const REPLAY_GRACE_MS = 30_000;
export const MAX_REPLAY_ITEMS = MAX_RECORDING_ITEMS;

/** The time a replay may take: the budget the generated spec gives its test, plus a grace period for the process. */
export function replayTimeoutMs(req: ReplayRequest): number {
  return replayBudgetMs(req) + REPLAY_GRACE_MS;
}

/** The test's own time budget (the same one the exported spec sets). */
export function replayBudgetMs(req: ReplayRequest): number {
  return runBudgetMs([...req.actions, ...req.checkpoints.map(() => ({}))]);
}

/** Structural check only: the companion builds the spec itself, it never executes caller-supplied code. */
export function validateReplayRequest(raw: unknown): ReplayRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const { session, actions, checkpoints } = raw as Record<string, unknown>;
  if (!session || typeof session !== 'object') return null;
  const s = session as Record<string, unknown>;
  if (typeof s.origin !== 'string' || typeof s.entryRoute !== 'string' || typeof s.targetLabel !== 'string') return null;
  if (!Array.isArray(actions) || !Array.isArray(checkpoints)) return null;
  if (actions.length + checkpoints.length > MAX_REPLAY_ITEMS) return null;
  return raw as ReplayRequest;
}

/** Origin the exported spec will navigate to (mirrors buildPlaywrightSpec's BASE_URL). */
export function replayOrigin(session: RecordingSession): string | null {
  const probe = buildPlaywrightSpec(session, [], []);
  const m = probe.match(/process\.env\.BASE_URL \?\? ("(?:[^"\\]|\\.)*")/);
  if (!m?.[1]) return null;
  try {
    return new URL(JSON.parse(m[1]) as string).origin;
  } catch {
    return null;
  }
}

/**
 * Local development origins a user may replay without listing them: loopback, private LAN and
 * .local hosts. Deliberately excludes link-local (169.254.x, cloud metadata) and public hosts,
 * which still need an explicit BHRAMASTRA_ALLOWED_ORIGIN.
 */
export function isLocalDevOrigin(origin: string): boolean {
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '[::1]') return true;
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((part) => Number(part) > 255)) return false;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function findPackageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(join(dir, 'node_modules', '@playwright', 'test'))) return dir;
    dir = resolve(dir, '..');
  }
  throw new Error('Playwright Test is not installed next to the companion.');
}

interface JsonSuite { specs?: Array<{ tests?: Array<{ results?: Array<{ status?: string; error?: { message?: string }; steps?: Array<{ title: string; error?: unknown }> }> }> }>; suites?: JsonSuite[] }

function collectResults(suites: JsonSuite[] | undefined, out: Array<NonNullable<NonNullable<JsonSuite['specs']>[number]['tests']>[number]>): void {
  for (const suite of suites ?? []) {
    for (const spec of suite.specs ?? []) out.push(...(spec.tests ?? []));
    collectResults(suite.suites, out);
  }
}

const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

/** The most output kept from the runner (its JSON report); the rest is dropped. */
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/** Collects a stream as text, up to {@link MAX_OUTPUT_BYTES}. */
function collect(stream: NodeJS.ReadableStream | null): () => string {
  const chunks: Buffer[] = [];
  let size = 0;
  stream?.on('data', (chunk: Buffer) => {
    if (size >= MAX_OUTPUT_BYTES) return;
    chunks.push(chunk.subarray(0, MAX_OUTPUT_BYTES - size));
    size += chunk.length;
  });
  return () => Buffer.concat(chunks).toString('utf8');
}

/** How long a stopped replay's processes get to close their browser before they are killed. */
export const STOP_GRACE_MS = 5000;

/**
 * Stops a replay and every process it started. A worker stopped only through its runner closes gracefully, so an
 * action already under way can still finish. The runner is therefore started as the leader of its own process group
 * and the whole group is told to stop (its workers then close their browsers), then killed if the runner has not
 * exited. When the runner exits, whatever is left of its group is killed at once and the late kill is cancelled, so
 * it can never reach a process that later reuses the number. Windows has no process groups: taskkill stops the tree.
 */
export function stopProcessTree(child: ChildProcess, graceMs = STOP_GRACE_MS): void {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).once('error', () => child.kill());
    return;
  }
  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      process.kill(-pid, signal);
    } catch {
      // The group is already gone.
    }
  };
  signalGroup('SIGTERM');
  const late = setTimeout(() => signalGroup('SIGKILL'), graceMs);
  late.unref();
  child.once('exit', () => {
    clearTimeout(late);
    signalGroup('SIGKILL');
  });
}

/**
 * The replay's Playwright config. Actions and navigations get the same limits as a suite run, so a missing
 * element fails with its locator in the message instead of when the whole test runs out of time.
 */
export function replayConfig(budgetMs: number, headless: boolean): string {
  const use = { headless, ...channelOptions(), actionTimeout: RUN_TIMEOUTS.action, navigationTimeout: RUN_TIMEOUTS.navigation };
  return `import { defineConfig } from '@playwright/test'; export default defineConfig({ testDir: '.', timeout: ${budgetMs}, retries: 0, use: ${JSON.stringify(use)} });`;
}

/**
 * The replay child's environment. Runtime inputs (`PARAM_n`, `UPLOAD_n`) left in the companion's shell are
 * dropped, as a suite run drops them: they belong to another spec, and an upload then uses its stand-in.
 */
export function replayEnvironment(base: NodeJS.ProcessEnv, storageStatePath?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) if (!/^(PARAM|UPLOAD)_\d+$/.test(key)) env[key] = value;
  if (storageStatePath) env.AUTH_STATE_PATH = storageStatePath;
  return env;
}

export async function runReplay(
  req: ReplayRequest,
  opts: { signal?: AbortSignal; headless?: boolean; storageStatePath?: string } = {}
): Promise<ReplayResult> {
  const started = Date.now();
  // Cancelled before it began: nothing runs.
  if (opts.signal?.aborted) return { passed: false, durationMs: 0, steps: [], error: 'Replay cancelled before it started.' };
  const root = findPackageRoot();
  const base = join(root, '.replay-tmp');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'run-'));
  try {
    writeFileSync(join(dir, 'exported.spec.ts'), buildPlaywrightSpec(req.session, req.actions, req.checkpoints, { runTimeouts: RUN_TIMEOUTS }));
    writeFileSync(join(dir, 'playwright.config.ts'), replayConfig(replayBudgetMs(req), opts.headless ?? true));
    const env = replayEnvironment(process.env, opts.storageStatePath);
    const { stdout, stderr, code } = await new Promise<{ stdout: string; stderr: string; code: number }>((done) => {
      const child = spawn(
        process.execPath,
        [join(root, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '--config', join(dir, 'playwright.config.ts'), '--reporter=json'],
        // Its own process group, so a stop reaches the workers too (see stopProcessTree).
        { cwd: dir, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }
      );
      const out = collect(child.stdout);
      const err = collect(child.stderr);
      const stop = () => stopProcessTree(child);
      const timer = setTimeout(stop, replayTimeoutMs(req));
      const finish = (exitCode: number) => {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', stop);
        done({ stdout: out(), stderr: err(), code: exitCode });
      };
      child.once('error', () => finish(1));
      child.once('close', (exitCode) => finish(exitCode ?? 1));
      if (opts.signal?.aborted) stop();
      else opts.signal?.addEventListener('abort', stop, { once: true });
    });
    const durationMs = Date.now() - started;
    let report: { suites?: JsonSuite[] } | undefined;
    try { report = JSON.parse(stdout); } catch { report = undefined; }
    if (!report) {
      return { passed: false, durationMs, steps: [], error: stripAnsi(stderr || 'Replay produced no report.').slice(0, 2000) };
    }
    const tests: Array<NonNullable<NonNullable<JsonSuite['specs']>[number]['tests']>[number]> = [];
    collectResults(report.suites, tests);
    const result = tests[0]?.results?.[0];
    const steps: ReplayStepResult[] = (result?.steps ?? [])
      .filter((s) => !/^(Before|After|Worker|Fixture|Attach)\b/i.test(s.title))
      .map((s) => ({ title: s.title, status: s.error ? 'failed' : 'passed' }));
    const passed = code === 0 && result?.status === 'passed';
    return {
      passed,
      durationMs,
      steps,
      ...(passed ? {} : { error: stripAnsi(result?.error?.message ?? stderr ?? 'Replay failed.').slice(0, 2000) }),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
