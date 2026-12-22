// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BODY_EXPIRY_MS, MAX_BODY_BYTES_TOTAL, MAX_HISTORY_ENTRIES, createHistoryStore, type HistoryStore,
} from './historyStore';

const DAY = 24 * 60 * 60 * 1000;
let store: HistoryStore;
let n = 0;

function meta(over: Record<string, unknown> = {}) {
  return { method: 'GET', url: 'https://api.example.test/a', status: 200, elapsedMs: 12, runner: 'browser' as const, ...over };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-03T09:00:00Z'));
  store = createHistoryStore(`wb-history-test-${++n}`);
});
afterEach(async () => {
  await store.close();
  vi.useRealTimers();
});

describe('local history store', () => {
  it('keeps metadata of the last 50 sends, newest first', async () => {
    for (let i = 0; i < MAX_HISTORY_ENTRIES + 5; i++) {
      vi.setSystemTime(Date.now() + 1000);
      await store.record(meta({ url: `https://api.example.test/${i}` }));
    }
    const list = await store.list();
    expect(list).toHaveLength(MAX_HISTORY_ENTRIES);
    expect(list[0]!.url).toBe(`https://api.example.test/${MAX_HISTORY_ENTRIES + 4}`);
    expect(list.at(-1)!.url).toBe('https://api.example.test/5');
  });

  it('does not keep bodies unless the switch is on', async () => {
    const id = await store.record(meta(), new Uint8Array([1, 2, 3]));
    expect(await store.body(id)).toBeNull();
    expect((await store.list())[0]!.bodyKept).toBe(false);
  });

  it('keeps bytes exactly (binary safe) when the switch is on', async () => {
    await store.setKeepBodies(true);
    const bytes = new Uint8Array([0, 255, 128, 10, 13, 0xc3, 0x28]);
    const id = await store.record(meta(), bytes);
    const kept = await store.body(id);
    expect(Array.from(kept!)).toEqual(Array.from(bytes));
    expect((await store.list())[0]!.bodyKept).toBe(true);
  });

  it('expires bodies after 7 days but keeps the entry', async () => {
    await store.setKeepBodies(true);
    const id = await store.record(meta(), new Uint8Array([1]));
    vi.setSystemTime(Date.now() + BODY_EXPIRY_MS - 1);
    expect(await store.body(id)).not.toBeNull();
    vi.setSystemTime(Date.now() + 2);
    expect(await store.body(id)).toBeNull();
    const [entry] = await store.list();
    expect(entry!.bodyKept).toBe(false);
    expect(entry!.bodyExpired).toBe(true);
  });

  it('drops the oldest bodies to stay under 50 MB and refuses one bigger than the cap', async () => {
    await store.setKeepBodies(true);
    const big = new Uint8Array(20 * 1024 * 1024);
    const a = await store.record(meta(), big);
    vi.setSystemTime(Date.now() + 1000);
    const b = await store.record(meta(), big);
    vi.setSystemTime(Date.now() + 1000);
    const c = await store.record(meta(), big);
    expect(await store.body(a)).toBeNull();
    expect(await store.body(b)).not.toBeNull();
    expect(await store.body(c)).not.toBeNull();
    const tooBig = await store.record(meta(), new Uint8Array(MAX_BODY_BYTES_TOTAL + 1));
    expect(await store.body(tooBig)).toBeNull();
    expect((await store.list())[0]!.bodyTooLarge).toBe(true);
  });

  it('turning the switch off deletes kept bodies', async () => {
    await store.setKeepBodies(true);
    const id = await store.record(meta(), new Uint8Array([1]));
    await store.setKeepBodies(false);
    expect(await store.body(id)).toBeNull();
    expect(await store.keepBodies()).toBe(false);
  });

  it('never writes to chrome.storage.sync', async () => {
    const sync = { set: vi.fn() };
    vi.stubGlobal('chrome', { storage: { sync } });
    await store.setKeepBodies(true);
    await store.record(meta(), new Uint8Array([1]));
    expect(sync.set).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('stores no URL query values or secrets: only what the caller passed as metadata', async () => {
    await store.record(meta({ url: 'https://api.example.test/a?token=SECRETVALUE' }));
    expect(JSON.stringify(await store.list())).not.toContain('SECRETVALUE');
  });
});
