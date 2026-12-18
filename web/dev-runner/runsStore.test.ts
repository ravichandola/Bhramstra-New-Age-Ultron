// @vitest-environment node
import { existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newRun, type StoredRun } from './runState';
import { RunsStore } from './runsStore';

const request = { specs: [], grep: null, headed: false, rebuild: false };
const run = (second: number, over: Partial<StoredRun> = {}): StoredRun => ({
  ...newRun(`20261216T1015${String(second).padStart(2, '0')}Z-abc123`, request, new Date(`2026-12-16T10:15:${String(second).padStart(2, '0')}Z`), 's1'),
  ...over,
});

let dir: string;
let store: RunsStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fr-runs-'));
  store = new RunsStore(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('RunsStore', () => {
  it('creates a run folder with its record and reads it back', async () => {
    const r = run(1);
    const folder = await store.create(r);
    expect(folder).toBe(join(dir, r.id));
    expect(await store.get(r.id)).toEqual(r);
    expect(existsSync(join(folder, 'run.json.tmp'))).toBe(false);
  });

  it('keeps the exit record when an async save is still in flight, and leaves no temporary file', async () => {
    const r = run(1);
    await store.create(r);
    const late = store.save({ ...r, status: 'running', message: 'x'.repeat(200_000) });
    store.saveSync({ ...r, status: 'interrupted' });
    await late;
    expect(JSON.parse(readFileSync(join(dir, r.id, 'run.json'), 'utf8')).status).toBe('interrupted');
    expect(readdirSync(join(dir, r.id)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('saves changes, also synchronously', async () => {
    const r = run(1);
    await store.create(r);
    await store.save({ ...r, status: 'running' });
    expect((await store.get(r.id))?.status).toBe('running');
    store.saveSync({ ...r, status: 'interrupted' });
    expect(JSON.parse(readFileSync(join(dir, r.id, 'run.json'), 'utf8')).status).toBe('interrupted');
  });

  it('lists newest first, ignoring other folders, up to a limit', async () => {
    for (const s of [3, 1, 2]) await store.create(run(s));
    mkdirSync(join(dir, 'manual-check'));
    expect((await store.list()).map((r) => r.id)).toEqual(['20261216T101503Z-abc123', '20261216T101502Z-abc123', '20261216T101501Z-abc123']);
    expect(await store.list(1)).toHaveLength(1);
  });

  it('lists an unreadable record as an error instead of failing', async () => {
    const r = run(1);
    await store.create(r);
    writeFileSync(join(dir, r.id, 'run.json'), '{oops');
    mkdirSync(join(dir, '20261216T101509Z-abc123'));
    expect((await store.list()).map((x) => [x.id, x.status])).toEqual([
      ['20261216T101509Z-abc123', 'error'],
      [r.id, 'error'],
    ]);
  });

  it('get refuses ids that are not run ids, and answers null for a missing run', async () => {
    expect(await store.get('../../etc')).toBeNull();
    expect(await store.get('20261216T101501Z-zzzzzz')).toBeNull();
    expect(() => store.runDir('..')).toThrow('Not a run id');
  });

  it('is empty when the folder does not exist yet', async () => {
    expect(await new RunsStore(join(dir, 'missing')).list()).toEqual([]);
  });

  it('prunes all but the newest, never the active run', async () => {
    for (const s of [1, 2, 3, 4]) await store.create(run(s));
    const removed = await store.prune(2, '20261216T101501Z-abc123');
    expect(removed).toEqual(['20261216T101502Z-abc123']);
    expect(await store.ids()).toEqual(['20261216T101504Z-abc123', '20261216T101503Z-abc123', '20261216T101501Z-abc123']);
  });

  it('marks runs left going by a stopped server as interrupted and returns them as they were', async () => {
    await store.create(run(1, { status: 'running', pid: 4242 }));
    await store.create(run(2, { status: 'passed' }));
    const left = await store.interruptLeftovers(new Date('2026-12-16T10:20:00Z'));
    expect(left.map((r) => [r.id, r.pid])).toEqual([['20261216T101501Z-abc123', 4242]]);
    expect(await store.get('20261216T101501Z-abc123')).toMatchObject({ status: 'interrupted', pid: null });
    expect((await store.get('20261216T101502Z-abc123'))?.status).toBe('passed');
  });
});
