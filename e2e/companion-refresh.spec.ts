import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

type Reply = { ok?: boolean; pid?: number; baseUrl?: string; pairingToken?: string; reused?: boolean; restarted?: boolean; previousBaseUrl?: string; nothingRunning?: boolean; error?: string };

/** One Chrome Native Messaging round trip with the real built native host. */
async function ask(hostPath: string, home: string, message: Record<string, unknown>): Promise<Reply> {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const frame = Buffer.alloc(4 + body.length);
  frame.writeUInt32LE(body.length, 0);
  body.copy(frame, 4);
  return new Promise<Reply>((resolve, reject) => {
    const child = spawn(process.execPath, [hostPath], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HOME: home } });
    const out: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.once('error', reject);
    child.once('exit', () => {
      const merged = Buffer.concat(out);
      if (merged.length < 4) return reject(new Error('Native host answered nothing.'));
      resolve(JSON.parse(merged.subarray(4, 4 + merged.readUInt32LE(0)).toString('utf8')) as Reply);
    });
    child.stdin.write(frame);
    child.stdin.end();
  });
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const health = async (r: Reply) =>
  (await (await fetch(`${r.baseUrl}/v1/health`, { headers: { Authorization: `Bearer ${r.pairingToken}` } })).json()) as { buildId: string; pid: number; busy: boolean };

test('a companion left running after a rebuild is replaced, and one that is current is kept', async () => {
  // A private copy of the build next to the repo (so node_modules resolves), so changing it never touches dist-server.
  const dir = path.resolve(process.cwd(), `dist-server-refresh-${process.pid}`);
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'bhramastra-refresh-'));
  const pids: number[] = [];
  try {
    await fs.cp(path.resolve(process.cwd(), 'dist-server'), dir, { recursive: true });
    const host = path.join(dir, 'nativeHost.mjs');
    const request = (action: string) => ask(host, home, { action, allowPublicReadonly: true });

    // Nothing runs yet: refreshing must not start anything.
    expect(await request('refresh_if_stale')).toMatchObject({ ok: true, restarted: false, nothingRunning: true });

    const first = await request('ensure_running');
    expect(first).toMatchObject({ ok: true, reused: false });
    pids.push(first.pid!);
    const firstHealth = await health(first);
    expect(firstHealth.pid).toBe(first.pid);
    expect(firstHealth.busy).toBe(false);

    // Current build: kept, by ensure and by refresh.
    expect(await request('ensure_running')).toMatchObject({ ok: true, reused: true, pid: first.pid });
    expect(await request('refresh_if_stale')).toMatchObject({ ok: true, restarted: false });
    expect(alive(first.pid!)).toBe(true);

    // Rebuild: the file on disk changes, the running companion does not.
    await fs.appendFile(path.join(dir, 'companion.mjs'), '\n// rebuilt\n');
    const refreshed = await request('refresh_if_stale');
    expect(refreshed).toMatchObject({ ok: true, restarted: true, previousBaseUrl: first.baseUrl });
    pids.push(refreshed.pid!);
    expect(refreshed.pid).not.toBe(first.pid);
    expect(alive(first.pid!)).toBe(false);
    const secondHealth = await health(refreshed);
    expect(secondHealth.buildId).not.toBe(firstHealth.buildId);
    expect(secondHealth.pid).toBe(refreshed.pid);

    // And the replacement is current now.
    expect(await request('refresh_if_stale')).toMatchObject({ ok: true, restarted: false });
    expect(await request('ensure_running')).toMatchObject({ ok: true, reused: true, pid: refreshed.pid });

    // ensure_running replaces an older companion too.
    await fs.appendFile(path.join(dir, 'companion.mjs'), '\n// rebuilt again\n');
    const ensured = await request('ensure_running');
    expect(ensured).toMatchObject({ ok: true, restarted: true });
    pids.push(ensured.pid!);
    expect(alive(refreshed.pid!)).toBe(false);
  } finally {
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // already gone
      }
    }
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(home, { recursive: true, force: true });
  }
});
