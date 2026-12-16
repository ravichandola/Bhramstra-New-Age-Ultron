// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { exec, killTree, spawnDetached } from './processes';

const node = process.execPath;
const cwd = process.cwd();

describe('exec', () => {
  it('returns the exit code and output, with no shell (arguments are not interpreted)', async () => {
    const result = await exec(node, ['-e', 'console.log(process.argv[1]); console.error("err"); process.exit(3)', '$(echo hi); rm -rf /'], { cwd });
    expect(result).toEqual({ code: 3, stdout: '$(echo hi); rm -rf /\n', stderr: 'err\n' });
  });

  it('returns code null when the command is not installed', async () => {
    const result = await exec('bhramastra-no-such-command', [], { cwd });
    expect(result.code).toBeNull();
    expect(result.stderr).toMatch(/ENOENT/);
  });

  it('stops a command when asked', async () => {
    const abort = new AbortController();
    const pending = exec(node, ['-e', 'setTimeout(() => {}, 10000)'], { cwd, signal: abort.signal });
    abort.abort();
    expect((await pending).code).toBeNull();
  });
});

describe('spawnDetached and killTree', () => {
  it('streams output and reports the exit code', async () => {
    let output = '';
    const child = spawnDetached(node, ['-e', 'console.log("hello"); process.exit(2)'], { cwd, env: process.env, onOutput: (c) => { output += c; } });
    expect(child.pid).toBeGreaterThan(0);
    expect(await child.exited).toBe(2);
    expect(output).toBe('hello\n');
  });

  it.skipIf(process.platform === 'win32')('stops the whole process group', async () => {
    const child = spawnDetached(node, ['-e', 'setInterval(() => {}, 1000)'], { cwd, env: process.env, onOutput: () => undefined });
    killTree(child.pid, 'SIGTERM');
    expect(await child.exited).toBeNull();
  });

  it('ignores a process that is gone or a bad pid', () => {
    expect(() => killTree(-1, 'SIGTERM')).not.toThrow();
    expect(() => killTree(999_999, 'SIGTERM')).not.toThrow();
  });

  it('reports a command that cannot start', async () => {
    let output = '';
    const child = spawnDetached('bhramastra-no-such-command', [], { cwd, env: process.env, onOutput: (c) => { output += c; } });
    expect(await child.exited).toBeNull();
    expect(output).toMatch(/ENOENT/);
  });
});
