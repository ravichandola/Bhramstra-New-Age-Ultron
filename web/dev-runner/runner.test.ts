// @vitest-environment node
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StartFunctionalRun, TestEvent } from '../src/domain/functionalTests';
import type { Exec, ExecResult, SpawnOptions } from './processes';
import { newRun } from './runState';
import { RunsStore } from './runsStore';
import {
  childEnv, FunctionalRunnerService, functionalArgs, isLocalUrl, RunnerBusyError, supabaseApiUrl, tail, type RunnerDeps,
} from './runner';

const LOCAL_STATUS = 'Stopped services: []\n{"API_URL":"http://127.0.0.1:54321","DB_URL":"postgresql://x"}\n';
const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '' });
const failed = (stderr = 'nope'): ExecResult => ({ code: 1, stdout: '', stderr });

/** A fake child: the test writes its events and ends it. */
class FakeChild {
  pid = 4321;
  private finish!: (code: number | null) => void;
  exited = new Promise<number | null>((resolve) => { this.finish = resolve; });
  constructor(readonly args: readonly string[], readonly options: SpawnOptions) {}
  get dir(): string {
    return this.options.env.FR_RUN_DIR!;
  }
  emit(...events: TestEvent[]): void {
    for (const e of events) appendFileSync(join(this.dir, 'tests.ndjson'), `${JSON.stringify(e)}\n`);
  }
  report(): void {
    mkdirSync(join(this.dir, 'report'), { recursive: true });
    writeFileSync(join(this.dir, 'report', 'index.html'), '<html></html>');
  }
  exit(code: number | null): void {
    this.finish(code);
  }
}

const request = (over: Partial<StartFunctionalRun> = {}): StartFunctionalRun => ({ specs: ['admin/members.spec.ts'], grep: null, headed: false, rebuild: false, ...over });
const begin = (total: number): TestEvent => ({ seq: 1, type: 'begin', total });
const testEnd = (seq: number, status: 'passed' | 'failed', error?: string): TestEvent => ({
  seq, type: 'testEnd', id: `t${seq}`, title: `test ${seq}`, file: 'admin/members.spec.ts', line: seq, project: 'admin', status, durationMs: 3, ...(error ? { error } : {}),
});

let dir: string;
let store: RunsStore;
let calls: string[];
let kills: [number, string][];
let children: FakeChild[];
let clock: number;
let script: (command: string, args: readonly string[]) => ExecResult | undefined;

function runner(over: Partial<RunnerDeps> = {}): FunctionalRunnerService {
  const exec: Exec = async (command, args) => {
    calls.push([command, ...args].join(' '));
    return script(command, args) ?? ok();
  };
  return new FunctionalRunnerService({
    root: '/repo', store, exec,
    spawn: (command, args, options) => {
      calls.push(['node', ...args].join(' '));
      const child = new FakeChild(args, options);
      children.push(child);
      return child;
    },
    kill: (pid, signal) => kills.push([pid, signal]),
    now: () => new Date(clock),
    sleep: async (ms) => {
      clock += ms;
      await new Promise((r) => setTimeout(r, 1));
    },
    platform: 'darwin',
    env: { PATH: '/bin', WXT_SUPABASE_URL: 'https://hosted.supabase.co', WXT_SUPABASE_ANON_KEY: 'k', HOME: '/home/me' },
    newestSource: async () => 100,
    manifestTime: async () => 200,
    instance: 'server-1',
    pollMs: 5,
    ...over,
  });
}

/** Waits until the runner has started its child (the nth, counting from 0). */
async function child(n = 0): Promise<FakeChild> {
  for (let i = 0; i < 500 && children.length <= n; i++) await new Promise((r) => setTimeout(r, 2));
  const found = children[n];
  if (!found) throw new Error('no child started');
  return found;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fr-runner-'));
  store = new RunsStore(dir);
  calls = [];
  kills = [];
  children = [];
  clock = Date.parse('2026-12-16T10:15:30Z');
  script = (command, args) => (command === 'pnpm' && args.includes('status') ? ok(LOCAL_STATUS) : undefined);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('a run', () => {
  it('checks Docker and Supabase, runs the chosen admin spec without a build, and records the results', async () => {
    const service = runner();
    const started = await service.start(request());
    expect(started).toMatchObject({ status: 'preparing', specs: ['admin/members.spec.ts'] });
    expect(started).not.toHaveProperty('pid');
    expect(service.activeId()).toBe(started.id);

    const c = await child();
    expect(c.args).toEqual(['scripts/functional.mjs', '--skip-build', 'tests/functional-regression/admin/members.spec.ts']);
    expect(c.options.cwd).toBe('/repo');
    expect(c.options.env).toEqual({ PATH: '/bin', HOME: '/home/me', FR_RUN_DIR: join(dir, started.id) });

    c.emit(begin(2), testEnd(2, 'passed'));
    await expect.poll(async () => (await service.progress(started.id, 0))?.run.counts.done).toBe(1);
    expect((await service.progress(started.id, 1))?.events.map((e) => e.seq)).toEqual([2]);

    c.emit(testEnd(3, 'failed', '\u001b[31mExpected 1\u001b[39m'), { seq: 4, type: 'end', status: 'failed' });
    c.report();
    c.exit(1);
    await service.settled();

    expect(service.activeId()).toBeNull();
    const run = await store.get(started.id);
    expect(run).toMatchObject({
      status: 'failed', phase: 'tests', built: false, hasReport: true, pid: null,
      counts: { total: 2, done: 2, passed: 1, failed: 1, skipped: 0 },
      failures: [{ title: 'test 3', file: 'admin/members.spec.ts', line: 3, message: 'Expected 1' }],
    });
    expect(calls.slice(0, 2)).toEqual(['docker info', 'pnpm exec supabase status -o json']);
    expect(readFileSync(join(dir, started.id, 'log.txt'), 'utf8')).toContain('$ node scripts/functional.mjs --skip-build');
  });

  it('passes with exit code 0, and lists the run with its counts', async () => {
    const service = runner();
    const { id } = await service.start(request());
    const c = await child();
    c.emit(begin(1), testEnd(2, 'passed'));
    c.exit(0);
    await service.settled();
    const { active, runs } = await service.list(30);
    expect(active).toBeNull();
    expect(runs.map((r) => [r.id, r.status, r.counts.passed, r.hasReport])).toEqual([[id, 'passed', 1, false]]);
  });

  it('builds the extension when an extension spec is chosen and the build is stale, with the options', async () => {
    const service = runner({ newestSource: async () => 300 });
    const { id } = await service.start(request({ specs: ['extension/record.spec.ts'], grep: '@negative', headed: true }));
    const c = await child();
    expect(c.args).toEqual(['scripts/functional.mjs', '--grep', '@negative', 'tests/functional-regression/extension/record.spec.ts']);
    expect(c.options.env.HEADED).toBe('1');
    expect((await store.get(id))?.built).toBe(true);
    c.exit(0);
    await service.settled();
  });

  it('is an error, with the log tail, when the child stops before its tests', async () => {
    const service = runner();
    const { id } = await service.start(request({ specs: [] }));
    const c = await child();
    expect(c.args).toEqual(['scripts/functional.mjs', '--skip-build']);
    c.options.onOutput('Building...\nERROR: wxt build failed\n');
    c.exit(1);
    await service.settled();
    const run = await store.get(id);
    expect(run?.status).toBe('error');
    expect(run?.message).toContain('The run stopped before the tests started.');
    expect(run?.message).toContain('ERROR: wxt build failed');
  });

  it('refuses a second run while one is going', async () => {
    const service = runner();
    const { id } = await service.start(request());
    await expect(service.start(request())).rejects.toEqual(new RunnerBusyError(id));
    (await child()).exit(0);
    await service.settled();
    await expect(service.start(request())).resolves.toMatchObject({ status: 'preparing' });
    (await child(1)).exit(0);
    await service.settled();
  });

  it('answers null for progress of an unknown run', async () => {
    expect(await runner().progress('20261216T101530Z-zzzzzz', 0)).toBeNull();
  });
});

describe('Docker', () => {
  it('opens Docker Desktop on macOS and waits for it', async () => {
    let infos = 0;
    script = (command, args) => {
      if (command === 'docker' && args[0] === 'info') return ++infos >= 3 ? ok() : failed();
      if (command === 'pnpm') return ok(LOCAL_STATUS);
      return undefined;
    };
    const service = runner();
    await service.start(request());
    (await child()).exit(0);
    await service.settled();
    expect(calls.slice(0, 5)).toEqual(['docker info', 'docker --version', 'open -a Docker', 'docker info', 'docker info']);
  });

  it.each([
    ['not installed', 'darwin', true, 'Docker is not installed.'],
    ['stopped on Linux', 'linux', false, 'Start Docker Desktop, then press Run again.'],
    ['not starting in 3 minutes', 'darwin', false, 'Docker Desktop did not start in 3 minutes.'],
  ] as const)('ends the run when Docker is %s', async (_name, platform, missing, message) => {
    script = (command, args) => {
      if (command === 'docker' && args[0] === 'info') return failed();
      if (command === 'docker' && args[0] === '--version') return missing ? failed() : ok('Docker version 28');
      return undefined;
    };
    const service = runner({ platform });
    const { id } = await service.start(request());
    await service.settled();
    const run = await store.get(id);
    expect(run?.status).toBe('error');
    expect(run?.message).toContain(message);
    expect(children).toEqual([]);
  });
});

describe('Supabase', () => {
  it('starts the local Supabase when it is not running', async () => {
    let statuses = 0;
    script = (command, args) => {
      if (command === 'pnpm' && args.includes('status')) return ++statuses === 1 ? failed() : ok(LOCAL_STATUS);
      return undefined;
    };
    const service = runner();
    await service.start(request());
    (await child()).exit(0);
    await service.settled();
    expect(calls.slice(1, 4)).toEqual(['pnpm exec supabase status -o json', 'pnpm exec supabase start', 'pnpm exec supabase status -o json']);
  });

  it('ends the run when Supabase does not start', async () => {
    script = (command, args) => (command === 'pnpm' ? (args.includes('start') ? failed('port 54322 in use') : failed()) : undefined);
    const service = runner();
    const { id } = await service.start(request());
    await service.settled();
    expect((await store.get(id))?.message).toBe('The local Supabase did not start.\nport 54322 in use');
    expect(children).toEqual([]);
  });

  it('refuses a Supabase that is not on this computer', async () => {
    script = (command) => (command === 'pnpm' ? ok('{"API_URL":"https://abc.supabase.co"}') : undefined);
    const service = runner();
    const { id } = await service.start(request());
    await service.settled();
    expect((await store.get(id))?.message).toBe('The Supabase these tests would use is not on this computer (https://abc.supabase.co). The hosted project is never used.');
    expect(children).toEqual([]);
  });
});

describe('cancel and stop', () => {
  it('cancels a run with SIGINT to its process group', async () => {
    const service = runner();
    const { id } = await service.start(request());
    const c = await child();
    expect(await service.cancel('20261216T101530Z-zzzzzz')).toBeNull();
    await service.cancel(id);
    await service.cancel(id);
    expect(kills).toEqual([[4321, 'SIGINT']]);
    c.exit(130);
    await service.settled();
    expect((await store.get(id))?.status).toBe('cancelled');
  });

  it('escalates to SIGTERM and SIGKILL when the child does not stop', async () => {
    const service = runner({ cancelTermMs: 5, cancelKillMs: 15 });
    const { id } = await service.start(request());
    const c = await child();
    await service.cancel(id);
    await expect.poll(() => kills.map(([, s]) => s)).toEqual(['SIGINT', 'SIGTERM', 'SIGKILL']);
    c.exit(null);
    await service.settled();
  });

  it('cancels during Docker start without starting the tests', async () => {
    script = (command, args) => (command === 'docker' && args[0] === 'info' ? failed() : command === 'docker' ? ok() : undefined);
    const service = runner();
    const { id } = await service.start(request());
    await expect.poll(() => calls.includes('open -a Docker')).toBe(true);
    await service.cancel(id);
    await service.settled();
    expect((await store.get(id))?.status).toBe('cancelled');
    expect(children).toEqual([]);
  });

  it('marks the run interrupted at once when the dev server stops', async () => {
    const service = runner();
    const { id } = await service.start(request());
    await child();
    service.stopSync();
    expect(kills).toEqual([[4321, 'SIGINT']]);
    expect(service.activeId()).toBeNull();
    expect(JSON.parse(readFileSync(join(dir, id, 'run.json'), 'utf8'))).toMatchObject({ status: 'interrupted', pid: null });
    runner().stopSync();
  });

  it('on start, stops a child left alive by a crashed server, and only a functional run', async () => {
    const start = new Date(clock);
    await store.create({ ...newRun('20261216T101501Z-aaaaaa', request(), start, 'old'), status: 'running', pid: 111 });
    await store.create({ ...newRun('20261216T101502Z-bbbbbb', request(), start, 'old'), status: 'running', pid: 222 });
    script = (command, args) => (command === 'ps' ? (args.includes('111') ? ok('node scripts/functional.mjs') : ok('vim notes.txt')) : undefined);
    await runner().recover();
    expect(kills).toEqual([[111, 'SIGTERM']]);
    expect((await store.get('20261216T101502Z-bbbbbb'))?.status).toBe('interrupted');
  });
});

describe('helpers', () => {
  it('supabaseApiUrl reads the JSON among other lines', () => {
    expect(supabaseApiUrl(LOCAL_STATUS)).toBe('http://127.0.0.1:54321');
    expect(supabaseApiUrl('no json')).toBeNull();
    expect(supabaseApiUrl('{broken')).toBeNull();
    expect(supabaseApiUrl('{"DB_URL":"x"}')).toBeNull();
  });

  it('isLocalUrl accepts only this computer', () => {
    expect(['http://127.0.0.1:54321', 'http://localhost:54321', 'http://[::1]:54321'].every(isLocalUrl)).toBe(true);
    expect(['https://abc.supabase.co', 'http://127.0.0.1.evil.test', 'not a url'].some(isLocalUrl)).toBe(false);
  });

  it('childEnv drops WXT_* and an inherited HEADED or FR_RUN_DIR', () => {
    expect(childEnv({ A: '1', WXT_X: 'h', HEADED: '1', FR_RUN_DIR: '/elsewhere' }, '/runs/r', false)).toEqual({ A: '1', FR_RUN_DIR: '/runs/r' });
    expect(childEnv({}, '/runs/r', true)).toEqual({ FR_RUN_DIR: '/runs/r', HEADED: '1' });
  });

  it('functionalArgs puts flags first and specs under the suite folder', () => {
    expect(functionalArgs(request({ specs: ['cross/team.spec.ts'], grep: '@positive' }), true)).toEqual([
      'scripts/functional.mjs', '--grep', '@positive', 'tests/functional-regression/cross/team.spec.ts',
    ]);
  });

  it('tail keeps the last lines', () => {
    expect(tail('1\n2\n3\n', 2)).toBe('2\n3');
  });
});
