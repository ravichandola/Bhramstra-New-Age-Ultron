/** Recognising and stopping a companion process. Shared by the native host and the installer. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** The command that prints a process's command line on this system. */
export function commandLineQuery(os: NodeJS.Platform, pid: number): [string, string[]] {
  return os === 'win32'
    ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]]
    : ['ps', ['-p', String(pid), '-o', 'command=']];
}

/**
 * The environment for that command. Windows PowerShell started from PowerShell 7 inherits a module path it
 * cannot load from; without the variable it uses its own.
 */
export function queryEnv(env: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
}

/** Is this process one of our companions? Checked before stopping it, so a reused process id is never killed. */
export async function isCompanionProcess(pid: number): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(...commandLineQuery(process.platform, pid), { env: queryEnv() });
    return /companion\.mjs/.test(stdout);
  } catch {
    return false;
  }
}

/** Stop a companion started earlier, and wait briefly for it to go. */
export async function stopCompanion(pid: number): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
  if (!(await isCompanionProcess(pid))) return false;
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return false;
  }
  for (let i = 0; i < 20; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
  }
  return true;
}
