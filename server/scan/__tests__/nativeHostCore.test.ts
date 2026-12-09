import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fileBuildId } from '../buildId.ts';
import { type CompanionHealth, type CompanionState, type EnsureDeps, ensureRunning, refreshIfStale } from '../nativeHostCore.ts';

const OLD: CompanionState = { pid: 111, port: 5001, baseUrl: 'http://127.0.0.1:5001', pairingToken: 'old-token', startedAt: 1 };
const NEW: CompanionState = { pid: 222, port: 5002, baseUrl: 'http://127.0.0.1:5002', pairingToken: 'new-token', startedAt: 2 };

function deps(over: { running?: CompanionState | null; health?: CompanionHealth | null; stop?: EnsureDeps['stop']; start?: EnsureDeps['start'] } = {}) {
  const calls: string[] = [];
  const d: EnsureDeps = {
    readState: async () => (over.running === undefined ? OLD : over.running),
    health: async () => (over.health === undefined ? { buildId: 'build-A', pid: 111, busy: false } : over.health),
    expectedBuildId: 'build-A',
    stop: over.stop ?? vi.fn(async (pid: number) => { calls.push(`stop ${pid}`); return true; }),
    start: over.start ?? vi.fn(async () => { calls.push('start'); return NEW; }),
    saveState: vi.fn(async () => { calls.push('save'); }),
  };
  return { d, calls };
}

describe('ensureRunning', () => {
  it('reuses a companion that is the current build', async () => {
    const { d, calls } = deps();
    expect(await ensureRunning(d)).toMatchObject({ ok: true, reused: true, pid: 111, pairingToken: 'old-token' });
    expect(calls).toEqual([]);
  });

  it('replaces an older companion that is idle: stops it by the pid it reports, starts the new one and saves it', async () => {
    const { d, calls } = deps({ health: { buildId: 'build-OLD', pid: 111, busy: false } });
    expect(await ensureRunning(d)).toEqual({ ok: true, pid: 222, baseUrl: NEW.baseUrl, port: 5002, pairingToken: 'new-token', reused: false, restarted: true, previousBaseUrl: OLD.baseUrl });
    expect(calls).toEqual(['stop 111', 'start', 'save']);
  });

  it('treats a companion from before the fingerprint existed as older', async () => {
    const { d, calls } = deps({ health: {} });
    expect(await ensureRunning(d)).toMatchObject({ ok: true, restarted: true });
    expect(calls).toEqual(['stop 111', 'start', 'save']);
  });

  it('leaves an older companion alone while it is busy, and says it is out of date', async () => {
    const { d, calls } = deps({ health: { buildId: 'build-OLD', pid: 111, busy: true } });
    expect(await ensureRunning(d)).toMatchObject({ ok: true, reused: true, stale: true, pid: 111 });
    expect(calls).toEqual([]);
  });

  it('starts one when none answers, or none was ever started', async () => {
    for (const over of [{ health: null }, { running: null }]) {
      const { d, calls } = deps(over);
      expect(await ensureRunning(d)).toMatchObject({ ok: true, reused: false, pid: 222 });
      expect(calls).toEqual(['start', 'save']);
    }
  });

  it('still starts the new one when the old process was not recognised as ours, and reports a start failure', async () => {
    const { d, calls } = deps({ health: { buildId: 'x', pid: 111 }, stop: async () => false });
    expect(await ensureRunning(d)).toMatchObject({ ok: true, restarted: true });
    // The stop was refused, so only the new one is started.
    expect(calls).toEqual(['start', 'save']);
    const failing = deps({ health: null, start: async () => { throw new Error('port in use'); } });
    expect(await ensureRunning(failing.d)).toEqual({ ok: false, error: 'port in use' });
  });
});

describe('refreshIfStale', () => {
  it('starts nothing when no companion is running', async () => {
    for (const over of [{ running: null }, { health: null }]) {
      const { d, calls } = deps(over);
      expect(await refreshIfStale(d)).toEqual({ ok: true, restarted: false, reused: false, nothingRunning: true });
      expect(calls).toEqual([]);
    }
  });

  it('does nothing for a current companion, and leaves a busy older one alone', async () => {
    const current = deps();
    expect(await refreshIfStale(current.d)).toEqual({ ok: true, restarted: false, reused: false });
    const busy = deps({ health: { buildId: 'build-OLD', pid: 111, busy: true } });
    expect(await refreshIfStale(busy.d)).toEqual({ ok: true, restarted: false, reused: false, stale: true, busy: true });
    expect(current.calls).toEqual([]);
    expect(busy.calls).toEqual([]);
  });

  it('replaces an older idle companion and says which address it replaced', async () => {
    const { d, calls } = deps({ health: { buildId: 'build-OLD', pid: 111, busy: false } });
    expect(await refreshIfStale(d)).toMatchObject({ ok: true, restarted: true, previousBaseUrl: OLD.baseUrl, baseUrl: NEW.baseUrl, pairingToken: 'new-token' });
    expect(calls).toEqual(['stop 111', 'start', 'save']);
  });
});

describe('fileBuildId', () => {
  it('changes with the file and is stable otherwise', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bh-build-'));
    try {
      const file = join(dir, 'companion.mjs');
      writeFileSync(file, 'one');
      const a = fileBuildId(file);
      expect(fileBuildId(file)).toBe(a);
      writeFileSync(file, 'two');
      expect(fileBuildId(file)).not.toBe(a);
      expect(a).toMatch(/^[0-9a-f]{12}$/);
      expect(fileBuildId(join(dir, 'missing.mjs'))).toBe('unknown');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
