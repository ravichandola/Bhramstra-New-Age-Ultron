import { existsSync } from 'node:fs';
import { appendFile, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FunctionalRun, StartFunctionalRun, TestEvent } from '../src/domain/functionalTests';
import { needsBuild } from './freshness';
import type { Child, Exec, KillTree, SpawnDetached } from './processes';
import { applyEvents, finishRun, newRun, newRunId, parseNdjson, publicRun, type StoredRun } from './runState';
import type { RunsStore } from './runsStore';

/**
 * Runs the functional suite for the Admin Console's Functional tests page, one run at a time: Docker, the local
 * Supabase, the extension build when needed, then scripts/functional.mjs. See
 * docs/plans/2026-12-16-functional-tests-console.md.
 */

export interface RunnerDeps {
  /** The repository root. */
  root: string;
  store: RunsStore;
  exec: Exec;
  spawn: SpawnDetached;
  kill: KillTree;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  newestSource: () => Promise<number>;
  manifestTime: () => Promise<number | null>;
  /** Which dev server start this is; written in each record. */
  instance: string;
  pollMs?: number;
  /** How long cancel waits before SIGTERM and SIGKILL (tests make these short). */
  cancelTermMs?: number;
  cancelKillMs?: number;
}

export class RunnerBusyError extends Error {
  constructor(readonly active: string) {
    super('A run is already going. Wait for it, or cancel it.');
  }
}

export const DOCKER_WAIT_MS = 3 * 60_000;
export const SUPABASE_START_MS = 10 * 60_000;
export const CANCEL_TERM_MS = 15_000;
export const CANCEL_KILL_MS = 25_000;
const MAX_LOG = 20 * 1024 * 1024;
const MAX_EVENTS = 500;

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** The API address in `supabase status -o json`, which may print other lines around the JSON. */
export function supabaseApiUrl(stdout: string): string | null {
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start === -1 || end < start) return null;
  try {
    const status = JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>;
    return typeof status.API_URL === 'string' ? status.API_URL : null;
  } catch {
    return null;
  }
}

export function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** The child's environment: no WXT_* (hosted keys from `pnpm start` would beat .env.e2e), plus the run folder. */
export function childEnv(env: NodeJS.ProcessEnv, runDir: string, headed: boolean): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('WXT_') && key !== 'HEADED' && key !== 'FR_RUN_DIR') next[key] = value;
  }
  next.FR_RUN_DIR = runDir;
  if (headed) next.HEADED = '1';
  return next;
}

/** The arguments for scripts/functional.mjs. Spec paths were checked against the suite's files before. */
export function functionalArgs(request: StartFunctionalRun, build: boolean): string[] {
  return [
    'scripts/functional.mjs',
    ...(build ? [] : ['--skip-build']),
    ...(request.grep ? ['--grep', request.grep] : []),
    ...request.specs.map((s) => `tests/functional-regression/${s}`),
  ];
}

class Stopped extends Error {}

interface Active {
  run: StoredRun;
  dir: string;
  abort: AbortController;
  child: Child | null;
  cancelled: boolean;
  logBytes: number;
  /** The last event applied to the record. */
  lastSeq: number;
  timers: ReturnType<typeof setTimeout>[];
  done: Promise<void>;
}

export class FunctionalRunnerService {
  private active: Active | null = null;

  constructor(private readonly deps: RunnerDeps) {}

  activeId(): string | null {
    return this.active?.run.id ?? null;
  }

  /** Starts a run and returns at once; the run goes on in the background. */
  async start(request: StartFunctionalRun): Promise<FunctionalRun> {
    if (this.active) throw new RunnerBusyError(this.active.run.id);
    const now = this.deps.now();
    const run = newRun(newRunId(now), request, now, this.deps.instance);
    const slot = { run, dir: '', abort: new AbortController(), child: null, cancelled: false, logBytes: 0, lastSeq: 0, timers: [], done: Promise.resolve() } as Active;
    this.active = slot;
    try {
      slot.dir = await this.deps.store.create(run);
    } catch (error) {
      this.active = null;
      throw error;
    }
    slot.done = this.execute(slot, request);
    return publicRun(run);
  }

  /** Waits for the active run to end (tests). */
  async settled(): Promise<void> {
    await this.active?.done;
  }

  async list(limit: number): Promise<{ active: string | null; runs: FunctionalRun[] }> {
    const runs = await this.deps.store.list(limit);
    return { active: this.activeId(), runs: runs.map((r) => (r.id === this.active?.run.id ? publicRun(this.active.run) : publicRun(r))) };
  }

  /** A run with the events after `after`, at most 500 at a time. */
  async progress(id: string, after: number): Promise<{ run: FunctionalRun; events: TestEvent[]; next: number } | null> {
    const stored = id === this.active?.run.id ? this.active.run : await this.deps.store.get(id);
    if (!stored) return null;
    const all = await this.readEvents(join(this.deps.store.dir, id));
    const events = all.filter((e) => e.seq > after).slice(0, MAX_EVENTS);
    return { run: publicRun(stored), events, next: events.at(-1)?.seq ?? after };
  }

  /** Cancels the active run: SIGINT to its process group, then SIGTERM and SIGKILL if it does not stop. */
  async cancel(id: string): Promise<FunctionalRun | null> {
    const slot = this.active;
    if (!slot || slot.run.id !== id) return null;
    if (!slot.cancelled) {
      slot.cancelled = true;
      slot.abort.abort();
      const child = slot.child;
      if (child) {
        this.deps.kill(child.pid, 'SIGINT');
        slot.timers.push(setTimeout(() => this.deps.kill(child.pid, 'SIGTERM'), this.deps.cancelTermMs ?? CANCEL_TERM_MS));
        slot.timers.push(setTimeout(() => this.deps.kill(child.pid, 'SIGKILL'), this.deps.cancelKillMs ?? CANCEL_KILL_MS));
      }
    }
    return publicRun(slot.run);
  }

  /** When the dev server stops: stop the child and mark the run interrupted, synchronously. */
  stopSync(): void {
    const slot = this.active;
    if (!slot) return;
    slot.abort.abort();
    slot.timers.forEach(clearTimeout);
    if (slot.child) this.deps.kill(slot.child.pid, 'SIGINT');
    const now = this.deps.now();
    slot.run = {
      ...slot.run, status: 'interrupted', phaseText: null, finishedAt: now.toISOString(), pid: null,
      durationMs: now.getTime() - Date.parse(slot.run.startedAt), message: slot.run.message ?? 'The dev server stopped during this run.',
    };
    try {
      this.deps.store.saveSync(slot.run);
    } catch {
      // The folder may be gone; nothing else to do on exit.
    }
    this.active = null;
  }

  /** At dev server start: runs left going become interrupted, and a child still alive from them is stopped. */
  async recover(): Promise<void> {
    const left = await this.deps.store.interruptLeftovers(this.deps.now());
    for (const run of left) {
      if (!run.pid) continue;
      const ps = await this.deps.exec('ps', ['-o', 'command=', '-p', String(run.pid)], { cwd: this.deps.root, timeoutMs: 5000 });
      if (ps.code === 0 && ps.stdout.includes('scripts/functional.mjs')) this.deps.kill(run.pid, 'SIGTERM');
    }
  }

  private async update(slot: Active, change: Partial<StoredRun>): Promise<void> {
    slot.run = { ...slot.run, ...change };
    await this.deps.store.save(slot.run);
  }

  private checkStopped(slot: Active): void {
    if (slot.cancelled || slot.abort.signal.aborted) throw new Stopped();
  }

  private async log(slot: Active, text: string): Promise<void> {
    if (slot.logBytes >= MAX_LOG) return;
    const room = MAX_LOG - slot.logBytes;
    const chunk = text.length > room ? `${text.slice(0, room)}\n(log truncated)\n` : text;
    slot.logBytes += chunk.length;
    await appendFile(join(slot.dir, 'log.txt'), chunk).catch(() => undefined);
  }

  private async fail(slot: Active, message: string): Promise<never> {
    await this.update(slot, { message });
    throw new Stopped();
  }

  private exec(slot: Active, command: string, args: string[], timeoutMs: number) {
    return this.deps.exec(command, args, { cwd: this.deps.root, env: this.deps.env, timeoutMs, signal: slot.abort.signal });
  }

  private async docker(slot: Active): Promise<void> {
    await this.update(slot, { phase: 'docker', phaseText: 'Checking Docker' });
    if ((await this.exec(slot, 'docker', ['info'], 30_000)).code === 0) return;
    this.checkStopped(slot);
    if ((await this.exec(slot, 'docker', ['--version'], 10_000)).code !== 0) {
      await this.fail(slot, 'Docker is not installed. Get Docker Desktop (https://www.docker.com/products/docker-desktop/), then press Run again.');
    }
    if (this.deps.platform !== 'darwin') await this.fail(slot, 'Start Docker Desktop, then press Run again.');
    await this.update(slot, { phaseText: 'Starting Docker Desktop' });
    await this.exec(slot, 'open', ['-a', 'Docker'], 30_000);
    const until = this.deps.now().getTime() + DOCKER_WAIT_MS;
    while (this.deps.now().getTime() < until) {
      this.checkStopped(slot);
      await this.deps.sleep(2000);
      if ((await this.exec(slot, 'docker', ['info'], 30_000)).code === 0) return;
    }
    await this.fail(slot, 'Docker Desktop did not start in 3 minutes. Start it, then press Run again.');
  }

  private async supabase(slot: Active): Promise<void> {
    await this.update(slot, { phase: 'supabase', phaseText: 'Checking the local Supabase' });
    let status = await this.exec(slot, 'pnpm', ['exec', 'supabase', 'status', '-o', 'json'], 60_000);
    if (status.code !== 0) {
      this.checkStopped(slot);
      await this.update(slot, { phaseText: 'Starting the local Supabase (the first time takes a few minutes)' });
      const started = await this.exec(slot, 'pnpm', ['exec', 'supabase', 'start'], SUPABASE_START_MS);
      await this.log(slot, `${started.stdout}${started.stderr}`);
      this.checkStopped(slot);
      if (started.code !== 0) await this.fail(slot, `The local Supabase did not start.\n${tail(`${started.stdout}${started.stderr}`)}`);
      status = await this.exec(slot, 'pnpm', ['exec', 'supabase', 'status', '-o', 'json'], 60_000);
    }
    const url = supabaseApiUrl(status.stdout);
    if (!url || !isLocalUrl(url)) {
      await this.fail(slot, `The Supabase these tests would use is not on this computer (${url ?? 'unknown'}). The hosted project is never used.`);
    }
  }

  private async execute(slot: Active, request: StartFunctionalRun): Promise<void> {
    let exitCode: number | null = null;
    try {
      await this.docker(slot);
      this.checkStopped(slot);
      await this.supabase(slot);
      this.checkStopped(slot);

      const build = needsBuild({
        specs: request.specs, rebuild: request.rebuild, manifestTime: await this.deps.manifestTime(), newestSource: await this.deps.newestSource(),
      });
      await this.update(slot, { phase: build ? 'build' : 'tests', phaseText: build ? 'Building the extension' : 'Starting the tests', built: build });
      this.checkStopped(slot);

      const args = functionalArgs(request, build);
      await this.log(slot, `$ node ${args.join(' ')}\n`);
      const child = this.deps.spawn(process.execPath, args, {
        cwd: this.deps.root,
        env: childEnv(this.deps.env, slot.dir, request.headed),
        onOutput: (chunk) => void this.log(slot, chunk),
      });
      slot.child = child;
      if (slot.cancelled) this.deps.kill(child.pid, 'SIGINT');
      await this.update(slot, { pid: child.pid });

      let finished = false;
      const exited = child.exited.then((code) => {
        finished = true;
        return code;
      });
      while (!finished) {
        await Promise.race([exited, this.deps.sleep(this.deps.pollMs ?? 500)]);
        await this.catchUp(slot);
      }
      exitCode = await exited;
    } catch (error) {
      if (!(error instanceof Stopped)) await this.log(slot, `${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    } finally {
      slot.timers.forEach(clearTimeout);
      if (this.active === slot) {
        await this.catchUp(slot).catch(() => undefined);
        const logTail = tail(await readFile(join(slot.dir, 'log.txt'), 'utf8').catch(() => ''));
        const hasReport = existsSync(join(slot.dir, 'report', 'index.html'));
        slot.run = { ...finishRun(slot.run, { code: exitCode, cancelled: slot.cancelled, logTail, hasReport }, this.deps.now()), pid: null };
        await this.deps.store.save(slot.run).catch(() => undefined);
        this.active = null;
        await this.deps.store.prune(undefined, slot.run.id).catch(() => undefined);
      }
    }
  }

  /** Applies the events written since the last look. */
  private async catchUp(slot: Active): Promise<void> {
    const fresh = (await this.readEvents(slot.dir)).filter((e) => e.seq > slot.lastSeq);
    if (!fresh.length) return;
    slot.lastSeq = fresh.at(-1)!.seq;
    await this.update(slot, applyEvents(slot.run, fresh));
  }

  private async readEvents(dir: string): Promise<TestEvent[]> {
    const file = join(dir, 'tests.ndjson');
    if (!(await stat(file).catch(() => null))) return [];
    return parseNdjson(await readFile(file, 'utf8')).events;
  }
}

/** The last 20 lines of a log. */
export function tail(text: string, lines = 20): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}
