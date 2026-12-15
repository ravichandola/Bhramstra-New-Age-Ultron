import { spawn } from 'node:child_process';

/**
 * The only places the runner starts or stops processes. Always an argument list, never a shell, so nothing in a
 * request can become a command. The runner gets these injected, so its tests use fakes.
 */

export interface ExecResult {
  /** null when the command could not start (not installed) or was stopped. */
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type Exec = (command: string, args: readonly string[], options: ExecOptions) => Promise<ExecResult>;

export interface Child {
  pid: number;
  exited: Promise<number | null>;
}

export interface SpawnOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  onOutput: (chunk: string) => void;
}

export type SpawnDetached = (command: string, args: readonly string[], options: SpawnOptions) => Child;

export type KillTree = (pid: number, signal: NodeJS.Signals) => void;

const MAX_OUTPUT = 1024 * 1024;

export const exec: Exec = (command, args, options) =>
  new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(command, [...args], {
      cwd: options.cwd, env: options.env, signal: options.signal, timeout: options.timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], shell: false,
    });
    child.stdout.on('data', (d: Buffer) => { if (stdout.length < MAX_OUTPUT) stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { if (stderr.length < MAX_OUTPUT) stderr += d.toString(); });
    child.on('error', (error) => resolve({ code: null, stdout, stderr: stderr || error.message }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });

/** Starts a process in its own process group, so the whole tree (Playwright, browsers, servers) can be stopped. */
export const spawnDetached: SpawnDetached = (command, args, options) => {
  const child = spawn(command, [...args], { cwd: options.cwd, env: options.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  child.stdout?.on('data', (d: Buffer) => options.onOutput(d.toString()));
  child.stderr?.on('data', (d: Buffer) => options.onOutput(d.toString()));
  const exited = new Promise<number | null>((resolve) => {
    child.on('error', (error) => {
      options.onOutput(`${error.message}\n`);
      resolve(null);
    });
    child.on('exit', (code) => resolve(code));
  });
  return { pid: child.pid ?? -1, exited };
};

/** Signals a process group (POSIX) or a process tree (Windows). A group that is already gone is fine. */
export const killTree: KillTree = (pid, signal) => {
  if (pid <= 0) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', shell: false });
    } else {
      process.kill(-pid, signal);
    }
  } catch {
    // Already exited.
  }
};
