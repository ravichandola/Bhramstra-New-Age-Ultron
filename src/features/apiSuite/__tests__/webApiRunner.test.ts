import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpClient, HttpRequest } from '../../../apiRun/http';
import type { ApiSuite } from '../../../apiRun/types';
import { db } from '../../../storage/db';
import type { QueuedRun } from '../../regression/webRunner';
import type { SecretStore } from '../secretStore';
import { createApiRunner } from '../webApiRunner';

const suite: ApiSuite = {
  id: 's1', name: 'Shop', sourceKey: 'k', baseUrl: 'https://mine.test', auth: { type: 'bearer', values: {} }, variables: {}, authSchemes: [], createdAt: 1, flows: false,
  items: ['GET', 'POST'].map((method) => ({ id: method, title: method, operationKey: method, kind: 'happy', method, path: '/o', pathValues: {}, query: {}, headers: {}, expect: { status: '200' } })),
};
const job: QueuedRun = { id: 'q', kind: 'api', suiteId: 's1', suiteName: 'Shop', testCaseIds: null };
const store = (all: Record<string, Record<string, string>>): SecretStore => ({ read: async (id) => all[id] ?? {}, write: async (id, v) => void (all[id] = v) });
const sent: HttpRequest[] = [];
const http: HttpClient = { send: async (r) => (sent.push(r), { status: 200, headers: {}, body: '', ms: 1 }) };

beforeEach(async () => {
  sent.length = 0;
  await Promise.all([db.apiSuites.clear(), db.apiRuns.clear()]);
});

describe('a run asked for in the console', () => {
  it('needs the suite and the sign-in on this computer', async () => {
    const runner = createApiRunner({ secretStore: store({}), http });
    expect(await runner.start(job)).toMatch(/not on this computer/);
    await db.apiSuites.put(suite);
    expect(await runner.start(job)).toMatch(/enter token once/);
    expect(sent).toHaveLength(0);
  });

  it('runs reads only unless writes were asked for, and reports the counts', async () => {
    await db.apiSuites.put(suite);
    const runner = createApiRunner({ secretStore: store({ s1: { token: 't' } }), http });
    expect(await runner.start(job)).toBeNull();
    await vi.waitFor(() => expect(runner.progress().running).toBe(false));
    expect(sent.map((r) => r.method)).toEqual(['GET']);
    expect(runner.end()).toEqual({ status: 'finished', message: '1 passed, 0 failed, 0 to review, 1 skipped' });

    expect(await runner.start({ ...job, allowWrites: true })).toBeNull();
    await vi.waitFor(() => expect(runner.progress().running).toBe(false));
    expect(sent.map((r) => r.method)).toEqual(['GET', 'POST', 'GET']);
  });
});
