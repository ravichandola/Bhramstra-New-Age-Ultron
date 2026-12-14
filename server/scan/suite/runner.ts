import { spawn } from 'node:child_process';
import { browserChannel } from '../browserChannel.ts';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunEvent, RunPlanEntry, SuiteRunRequest } from '../../../src/regression/protocol.ts';
import { buildRegressionSpec } from '../../../src/regression/spec.ts';
import type { RegressionResult } from '../../../src/regression/types.ts';
import { findPackageRoot, replayOrigin } from '../replay.ts';
import { type AuthStore, redactSecrets } from './auth.ts';
import { buildAuthSetupSpec } from './authSetup.ts';
import {
  buildPlaywrightConfig,
  EVENT_PREFIX,
  REPORTER_FILE,
  REPORTER_SOURCE,
  SETUP_FILE,
  SPEC_FILE_RE,
  specFileName,
} from './playwrightConfig.ts';
import { aggregateAttempts, cleanError, failedResult, type RawAttempt, skippedResult } from './results.ts';

export interface RunnerOptions {
  runId: string;
  /** Folder that holds this run's evidence: `<runsDir>/<runId>`. */
  runDir: string;
  signal: AbortSignal;
  onEvent: (event: RunEvent) => void;
  /** Where saved logins live. Needed when the request has `auth`. */
  authStore?: AuthStore;
  retries?: number;
  /** Overall cap for the run. */
  deadlineMs?: number;
}

export interface RunnerOutcome {
  outcome: 'completed' | 'stopped' | 'error';
  results: RegressionResult[];
  durationMs: number;
  errorMessage?: string;
}

export const DEFAULT_DEADLINE_MS = 60 * 60_000;
const KILL_GRACE_MS = 4000;

/** Environment for the Playwright child: nothing from the caller's shell can change which address or login a test uses. */
export function runEnvironment(
  base: NodeJS.ProcessEnv,
  baseUrl: string | undefined,
  credentials?: { username: string; password: string },
  stepPassword?: string
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (key === 'BASE_URL' || key === 'AUTH_STATE_PATH' || /^BH_(AUTH|STEP)_/.test(key) || /^(PARAM|UPLOAD)_\d+$/.test(key)) continue;
    env[key] = value;
  }
  if (baseUrl) env.BASE_URL = baseUrl;
  // The only way a login reaches the browser: this child's environment, for this run.
  if (credentials) {
    env.BH_AUTH_USER = credentials.username;
    env.BH_AUTH_PASS = credentials.password;
  }
  if (stepPassword) env.BH_STEP_PASS = stepPassword;
  env.FORCE_COLOR = '0';
  env.NO_COLOR = '1';
  return env;
}

export function planOf(req: SuiteRunRequest): RunPlanEntry[] {
  return req.items.map((item, index) => ({ index, testCaseId: item.testCase.id, title: item.testCase.title }));
}

type ReporterEvent = RawAttempt & { type: string; file: string; final?: boolean };

/** Parse one stdout line from the reporter. Anything else Playwright prints is ignored. */
export function parseReporterLine(line: string): ReporterEvent | null {
  if (!line.startsWith(EVENT_PREFIX)) return null;
  try {
    const raw = JSON.parse(line.slice(EVENT_PREFIX.length)) as Record<string, unknown>;
    if (typeof raw.type !== 'string' || typeof raw.file !== 'string') return null;
    return {
      type: raw.type,
      file: raw.file,
      final: raw.final === true,
      retry: typeof raw.retry === 'number' ? raw.retry : 0,
      status: typeof raw.status === 'string' ? raw.status : '',
      durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : 0,
      ...(typeof raw.error === 'string' ? { error: raw.error } : {}),
      steps: Array.isArray(raw.steps) ? (raw.steps as RawAttempt['steps']) : [],
      attachments: Array.isArray(raw.attachments) ? (raw.attachments as RawAttempt['attachments']) : [],
      annotations: Array.isArray(raw.annotations) ? (raw.annotations as RawAttempt['annotations']) : [],
    };
  } catch {
    return null;
  }
}

function indexOfFile(file: string): number | null {
  const name = file.split(/[\\/]/).pop() ?? '';
  const m = SPEC_FILE_RE.exec(name);
  return m?.[1] ? Number(m[1]) - 1 : null;
}

/**
 * Run every test case of the suite in one `playwright test` process, one browser launch, a fresh context per
 * test. Specs are built here from validated data; the work folder is removed afterwards.
 */
export async function executeSuiteRun(req: SuiteRunRequest, opts: RunnerOptions): Promise<RunnerOutcome> {
  const started = Date.now();
  const plan = planOf(req);
  const results = new Map<number, RegressionResult>();
  const attempts = new Map<number, RawAttempt[]>();
  const finish = (index: number, result: RegressionResult) => {
    results.set(index, result);
    opts.onEvent({ type: 'test-end', index, result });
  };

  mkdirSync(opts.runDir, { recursive: true, mode: 0o700 });
  const root = findPackageRoot();
  const workDir = join(root, '.replay-tmp', `suite-${opts.runId}`);
  mkdirSync(workDir, { recursive: true });

  try {
    // Build every spec first; a test case whose spec cannot be built fails on its own, the rest still run.
    for (const [index, item] of req.items.entries()) {
      const entry = plan[index]!;
      let built: ReturnType<typeof buildRegressionSpec> = null;
      try {
        built = buildRegressionSpec(item.testCase);
      } catch {
        built = null;
      }
      if (!built) {
        finish(index, failedResult(entry, 'The test case could not be turned into a Playwright test.'));
        continue;
      }
      writeFileSync(join(workDir, specFileName(index)), built.spec);
    }

    if (results.size === req.items.length) {
      return { outcome: 'completed', results: plan.map((e) => results.get(e.index)!), durationMs: Date.now() - started };
    }

    let stateFile: string | undefined;
    if (req.auth) {
      if (!opts.authStore) throw new Error('Saved logins are not available in this companion.');
      opts.authStore.ensureDir();
      stateFile = opts.authStore.pathFor(req.auth.profile);
      const origin = req.baseUrl ? new URL(req.baseUrl).origin : replayOrigin(req.items[0]!.testCase.recording!.session);
      if (!origin) throw new Error('No address to sign in to.');
      writeFileSync(join(workDir, SETUP_FILE), buildAuthSetupSpec({ auth: req.auth, origin, stateFile }));
    }
    const secrets = [req.auth?.credentials?.password, req.stepPassword];
    const scrub = (text: string) => redactSecrets(text, secrets);
    writeFileSync(
      join(workDir, 'playwright.config.ts'),
      buildPlaywrightConfig({
        outputDir: join(opts.runDir, 'artifacts'),
        headless: !req.headed,
        channel: browserChannel(),
        ...(stateFile ? { setup: { stateFile } } : {}),
        retries: opts.retries,
        workers: req.workers,
      })
    );
    writeFileSync(join(workDir, REPORTER_FILE), REPORTER_SOURCE);

    const cli = join(root, 'node_modules', '@playwright', 'test', 'cli.js');
    const child = spawn(process.execPath, [cli, 'test', '--config', join(workDir, 'playwright.config.ts')], {
      cwd: workDir,
      env: runEnvironment(process.env, req.baseUrl, req.auth?.credentials, req.stepPassword),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stopped = false;
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const terminate = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGINT');
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
    };
    const onAbort = () => {
      stopped = true;
      terminate();
    };
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
    const deadline = setTimeout(() => {
      timedOut = true;
      terminate();
    }, opts.deadlineMs ?? DEFAULT_DEADLINE_MS);

    let stderr = '';
    let authFailure: string | undefined;
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = scrub((stderr + chunk.toString('utf8')).slice(-4000));
    });

    let buffer = '';
    const handleLine = (line: string) => {
      const ev = parseReporterLine(line);
      if (!ev) return;
      if ((ev.file.split(/[\\/]/).pop() ?? '') === SETUP_FILE) {
        if (ev.type === 'attempt-start') opts.onEvent({ type: 'auth', status: 'checking' });
        else if (ev.type === 'attempt-end') {
          if (ev.status === 'passed') {
            const how = ev.annotations?.find((a) => a.type === 'auth')?.description;
            opts.onEvent({ type: 'auth', status: 'ok', message: how === 'reused' ? 'Saved login is still valid.' : 'Signed in and saved the login.' });
          } else {
            authFailure = scrub(cleanError(ev.error ?? 'Sign-in failed.'));
            opts.onEvent({ type: 'auth', status: 'failed', message: authFailure });
          }
        }
        return;
      }
      const index = indexOfFile(ev.file);
      const entry = index === null ? undefined : plan[index];
      if (index === null || !entry) return;
      if (ev.type === 'attempt-start') {
        opts.onEvent({ type: 'test-start', index, testCaseId: entry.testCaseId, attempt: ev.retry });
      } else if (ev.type === 'attempt-end') {
        const list = attempts.get(index) ?? [];
        list.push({ ...ev, ...(ev.error ? { error: scrub(ev.error) } : {}) });
        attempts.set(index, list);
        if (ev.final) finish(index, aggregateAttempts(entry, list, opts.runDir));
      }
    };
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        handleLine(buffer.slice(0, nl).replace(/\r$/, ''));
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');
      }
    });

    const exitCode = await new Promise<number | null>((resolve) => {
      child.once('error', () => resolve(null));
      child.once('close', (code) => resolve(code));
    });
    clearTimeout(deadline);
    if (killTimer) clearTimeout(killTimer);
    opts.signal.removeEventListener('abort', onAbort);
    if (buffer) handleLine(buffer);

    // Tests that never reached a final attempt: stopped, timed out or the runner crashed.
    const noReport = results.size === 0 && attempts.size === 0;
    const reason = authFailure ? `Not run: sign-in failed. ${authFailure}` : stopped ? 'Stopped before this test ran.' : timedOut ? 'The run hit its time limit.' : 'The runner ended before this test finished.';
    for (const entry of plan) {
      if (results.has(entry.index)) continue;
      const partial = attempts.get(entry.index);
      finish(entry.index, partial?.length ? aggregateAttempts(entry, partial, opts.runDir) : skippedResult(entry, reason));
    }
    const ordered = plan.map((e) => results.get(e.index)!);
    if (authFailure && !stopped) {
      return { outcome: 'error', results: ordered, durationMs: Date.now() - started, errorMessage: `Sign-in failed. ${authFailure}` };
    }
    if (!stopped && noReport && exitCode !== 0) {
      return {
        outcome: 'error',
        results: ordered,
        durationMs: Date.now() - started,
        errorMessage: scrub(cleanError(stderr || 'Playwright produced no results.')),
      };
    }
    return {
      outcome: stopped ? 'stopped' : timedOut ? 'error' : 'completed',
      results: ordered,
      durationMs: Date.now() - started,
      ...(timedOut ? { errorMessage: 'The run hit its time limit.' } : {}),
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
