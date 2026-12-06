import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { startScanCompanionServer } from '../server/scan/companion';

test('companion falls back to an OS free port when requested port is busy', async () => {
  const blocker = net.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const blockerAddr = blocker.address();
  const busyPort = typeof blockerAddr === 'object' && blockerAddr ? blockerAddr.port : 0;

  const handle = await startScanCompanionServer({
    port: busyPort,
    allowPublicReadonly: true,
  });

  try {
    expect(handle.port).toBeGreaterThan(0);
    expect(handle.port).not.toBe(busyPort);

    const res = await fetch(`${handle.baseUrl}/v1/health`, {
      headers: {
        Authorization: `Bearer ${handle.pairingToken}`,
      },
    });
    expect(res.status).toBe(200);
  } finally {
    await handle.close();
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  }
});

test('nativeHost launches companion on a free port via Chrome Native Messaging stdio protocol', async () => {
  const nativeHostPath = path.resolve(process.cwd(), 'dist-server/nativeHost.mjs');
  const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bhramastra-nh-'));
  const reqBody = Buffer.from(
    JSON.stringify({ action: 'ensure_running', allowPublicReadonly: true }),
    'utf8'
  );
  const frame = Buffer.alloc(4 + reqBody.length);
  frame.writeUInt32LE(reqBody.length, 0);
  reqBody.copy(frame, 4);

  let spawnedPid = 0;
  try {
    const response = await new Promise<{
      ok?: boolean;
      pid?: number;
      baseUrl?: string;
      pairingToken?: string;
      port?: number;
    }>((resolve, reject) => {
      const child = spawn(process.execPath, [nativeHostPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, HOME: tmpHome },
      });
      const outChunks: Buffer[] = [];
      let errText = '';

      child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        errText += chunk.toString('utf8');
      });
      child.once('error', reject);
      child.once('exit', (code) => {
        const merged = Buffer.concat(outChunks);
        if (merged.length < 4) {
          reject(new Error(`Native host exited (${code}) without valid frame: ${errText}`));
          return;
        }
        const len = merged.readUInt32LE(0);
        const jsonStr = merged.subarray(4, 4 + len).toString('utf8');
        resolve(JSON.parse(jsonStr));
      });

      child.stdin.write(frame);
      child.stdin.end();
    });

    spawnedPid = response.pid ?? 0;
    expect(response.ok).toBe(true);
    expect(response.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(response.pairingToken).toBeTruthy();

    const healthRes = await fetch(`${response.baseUrl}/v1/health`, {
      headers: {
        Authorization: `Bearer ${response.pairingToken}`,
      },
    });
    expect(healthRes.status).toBe(200);
  } finally {
    if (spawnedPid > 0) {
      try {
        process.kill(spawnedPid, 'SIGTERM');
      } catch {
        // ignore if already exited
      }
    }
    await fs.rm(tmpHome, { recursive: true, force: true });
  }
});
