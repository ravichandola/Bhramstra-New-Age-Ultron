// @vitest-environment node
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { runReplay, stopProcessTree } from '../replay.ts';

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A runner that starts a worker of its own and prints the worker's pid, as Playwright's runner does. */
function startRunnerWithWorker() {
  const worker = "setInterval(() => {}, 1000)";
  const runner = `const { spawn } = require('node:child_process'); const w = spawn(process.execPath, ['-e', ${JSON.stringify(worker)}], { stdio: 'ignore' }); console.log(w.pid); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['-e', runner], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const workerPid = new Promise<number>((resolve) => child.stdout!.once('data', (d: Buffer) => resolve(Number(String(d).trim()))));
  return { child, workerPid };
}

describe.skipIf(process.platform === 'win32')('stopProcessTree', () => {
  it('stops the runner and the worker it started, so no test keeps clicking', async () => {
    const { child, workerPid } = startRunnerWithWorker();
    const worker = await workerPid;
    expect(alive(worker)).toBe(true);

    const exited = new Promise((resolve) => child.once('close', resolve));
    stopProcessTree(child, 200);
    await exited;

    await expect.poll(() => alive(worker), { timeout: 3000 }).toBe(false);
  });

  it('kills a process that ignores the polite stop once the grace period ends', async () => {
    const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((resolve) => child.stdout!.once('data', resolve));
    const exited = new Promise<NodeJS.Signals | null>((resolve) => child.once('close', (_code, signal) => resolve(signal)));

    stopProcessTree(child, 100);

    expect(await exited).toBe('SIGKILL');
  });

  it('kills a worker that ignores the polite stop as soon as its runner exits, without waiting for the grace period', async () => {
    const worker = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)";
    const runner = `const { spawn } = require('node:child_process'); const w = spawn(process.execPath, ['-e', ${JSON.stringify(worker)}], { stdio: 'ignore' }); console.log(w.pid); setInterval(() => {}, 1000);`;
    const child = spawn(process.execPath, ['-e', runner], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const workerPid = await new Promise<number>((resolve) => child.stdout!.once('data', (d: Buffer) => resolve(Number(String(d).trim()))));

    stopProcessTree(child, 60_000);

    await expect.poll(() => alive(workerPid), { timeout: 3000 }).toBe(false);
  });

  it('does nothing for a process that has already exited', async () => {
    const child = spawn(process.execPath, ['-e', ''], { detached: true, stdio: 'ignore' });
    await new Promise((resolve) => child.once('close', resolve));
    expect(() => stopProcessTree(child, 10)).not.toThrow();
  });
});

describe('runReplay', () => {
  it('runs nothing when Cancel came before it started', async () => {
    const abort = new AbortController();
    abort.abort();
    const result = await runReplay({ session: {}, actions: [], checkpoints: [] } as never, { signal: abort.signal });
    expect(result).toEqual({ passed: false, durationMs: 0, steps: [], error: 'Replay cancelled before it started.' });
  });
});
