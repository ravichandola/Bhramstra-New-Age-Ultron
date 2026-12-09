import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { fileBuildId } from './buildId.ts';
import { type CompanionHealth, type CompanionState, type EnsureDeps, ensureRunning, refreshIfStale } from './nativeHostCore.ts';

export const NATIVE_HOST_NAME = 'com.bhramastra.companion';

interface NativeRequest {
  action?: string;
  allowPublicReadonly?: boolean;
  extensionOrigin?: string;
}

const STATE_DIR = path.join(os.homedir(), '.bhramastra');
const STATE_FILE = path.join(STATE_DIR, 'companion-state.json');

function writeNativeMessage(payload: unknown): void {
  const json = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  process.stdout.write(Buffer.concat([header, json]));
}

async function readNativeMessage(): Promise<NativeRequest | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let expectedLength: number | null = null;
    let totalBytes = 0;

    const tryParse = () => {
      const merged = Buffer.concat(chunks);
      if (expectedLength === null && merged.length >= 4) {
        expectedLength = merged.readUInt32LE(0);
      }
      if (expectedLength !== null && merged.length >= 4 + expectedLength) {
        cleanup();
        const body = merged.subarray(4, 4 + expectedLength).toString('utf8');
        try {
          resolve(JSON.parse(body) as NativeRequest);
        } catch {
          resolve(null);
        }
      }
    };

    const onData = (chunk: Buffer) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > 64 * 1024) {
        cleanup();
        resolve(null);
        return;
      }
      chunks.push(buf);
      tryParse();
    };

    const onEnd = () => {
      cleanup();
      resolve(null);
    };

    const cleanup = () => {
      process.stdin.off('data', onData);
      process.stdin.off('end', onEnd);
    };

    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
  });
}

async function readStoredState(): Promise<CompanionState | null> {
  try {
    const raw = await fs.readFile(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CompanionState>;
    if (
      typeof parsed.pid === 'number' &&
      typeof parsed.port === 'number' &&
      typeof parsed.baseUrl === 'string' &&
      typeof parsed.pairingToken === 'string'
    ) {
      return parsed as CompanionState;
    }
  } catch {
    // Missing or unreadable state file
  }
  return null;
}

async function saveStoredState(state: CompanionState): Promise<void> {
  await fs.mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

/** The companion's health, or null when it does not answer. */
async function companionHealth(
  baseUrl: string,
  pairingToken: string,
  extensionOrigin?: string
): Promise<CompanionHealth | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${pairingToken}`,
    };
    if (extensionOrigin) {
      headers['X-Bhramastra-Extension-Origin'] = extensionOrigin;
    }
    const res = await fetch(`${baseUrl}/v1/health`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      ...(typeof body.buildId === 'string' ? { buildId: body.buildId } : {}),
      ...(typeof body.pid === 'number' ? { pid: body.pid } : {}),
      ...(typeof body.busy === 'boolean' ? { busy: body.busy } : {}),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const execFileAsync = promisify(execFile);

/** Is this process one of our companions? Checked before stopping it, so a reused process id is never killed. */
async function isCompanionProcess(pid: number): Promise<boolean> {
  if (process.platform === 'win32') return false;
  try {
    const { stdout } = await execFileAsync('ps', ['-p', String(pid), '-o', 'command=']);
    return /companion\.mjs/.test(stdout);
  } catch {
    return false;
  }
}

/** Stop a companion this host started earlier, and wait briefly for it to go. */
async function stopCompanion(pid: number): Promise<boolean> {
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

async function spawnCompanionOnFreePort(
  allowPublicReadonly: boolean
): Promise<CompanionState> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const companionPath = path.join(currentDir, 'companion.mjs');
  const args = [companionPath, '--port', '0', '--json-ready'];
  if (allowPublicReadonly) {
    args.push('--allow-public-readonly');
  }

  return new Promise<CompanionState>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });

    let stdoutBuffer = '';
    let stderrBuffer = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(stderrBuffer.trim() || 'Timed out waiting for companion startup.'));
    }, 8000);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (settled) return;
      stdoutBuffer += chunk.toString('utf8');
      const newlineIdx = stdoutBuffer.indexOf('\n');
      if (newlineIdx === -1) return;
      const line = stdoutBuffer.slice(0, newlineIdx).trim();
      try {
        const parsed = JSON.parse(line) as {
          ready?: boolean;
          pid?: number;
          port?: number;
          baseUrl?: string;
          pairingToken?: string;
        };
        if (parsed.ready && parsed.baseUrl && parsed.pairingToken && typeof parsed.port === 'number') {
          settled = true;
          clearTimeout(timer);
          child.stdout?.destroy();
          child.stderr?.destroy();
          child.unref();
          resolve({
            pid: parsed.pid ?? child.pid ?? 0,
            port: parsed.port,
            baseUrl: parsed.baseUrl,
            pairingToken: parsed.pairingToken,
            startedAt: Date.now(),
          });
        }
      } catch {
        // Wait for next line
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuffer += chunk.toString('utf8');
    });

    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new Error(
          stderrBuffer.trim() || `Companion process exited early with code ${code ?? 'unknown'}.`
        )
      );
    });
  });
}

async function main(): Promise<void> {
  const req = await readNativeMessage();
  if (!req || (req.action !== 'ensure_running' && req.action !== 'refresh_if_stale')) {
    writeNativeMessage({ ok: false, error: 'Unsupported native host action.' });
    return;
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const deps: EnsureDeps = {
    readState: readStoredState,
    health: (state: CompanionState) => companionHealth(state.baseUrl, state.pairingToken, req.extensionOrigin),
    expectedBuildId: fileBuildId(path.join(currentDir, 'companion.mjs')),
    stop: stopCompanion,
    start: () => spawnCompanionOnFreePort(req.allowPublicReadonly !== false),
    saveState: saveStoredState,
  };
  writeNativeMessage(req.action === 'refresh_if_stale' ? await refreshIfStale(deps) : await ensureRunning(deps));
}

void main();
