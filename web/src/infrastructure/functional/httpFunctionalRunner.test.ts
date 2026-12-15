import { describe, expect, it, vi } from 'vitest';
import { FunctionalRunnerError } from '../../application/ports';
import { HttpFunctionalRunner, OFFLINE, readDevToken } from './httpFunctionalRunner';

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function runner(reply: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => reply(String(url), init ?? {}));
  return { fetcher, api: new HttpFunctionalRunner('tok', fetcher as unknown as typeof fetch) };
}

describe('readDevToken', () => {
  it('reads the meta tag, or null without it', () => {
    const doc = document.implementation.createHTMLDocument('x');
    expect(readDevToken(doc)).toBeNull();
    const meta = doc.createElement('meta');
    meta.name = 'bhramastra-functional-token';
    meta.content = 'abc';
    doc.head.append(meta);
    expect(readDevToken(doc)).toBe('abc');
    meta.content = '';
    expect(readDevToken(doc)).toBeNull();
  });
});

describe('HttpFunctionalRunner', () => {
  it('sends the token on every call and reads specs', async () => {
    const { fetcher, api } = runner(() => answer(200, { specs: [{ path: 'admin/a.spec.ts' }] }));
    expect(await api.specs()).toEqual([{ path: 'admin/a.spec.ts' }]);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('/__functional/api/specs');
    expect(init?.headers).toEqual({ 'X-Bhramastra-Functional': 'tok' });
    expect(init?.cache).toBe('no-store');
  });

  it('starts a run with a JSON body', async () => {
    const { fetcher, api } = runner(() => answer(201, { run: { id: 'r1' } }));
    const request = { specs: ['admin/a.spec.ts'], grep: null, headed: true, rebuild: false };
    expect(await api.start(request)).toEqual({ id: 'r1' });
    const init = fetcher.mock.calls[0]![1]!;
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(request);
    expect(init.headers).toEqual({ 'X-Bhramastra-Functional': 'tok', 'Content-Type': 'application/json' });
  });

  it('lists runs and reads progress, or null for a gone run', async () => {
    const { fetcher, api } = runner((url) => (url.includes('gone') ? answer(404, { error: 'x' }) : url.includes('?after') ? answer(200, { run: {}, events: [], next: 4 }) : answer(200, { active: null, runs: [] })));
    expect(await api.runs(5)).toEqual({ active: null, runs: [] });
    expect(fetcher.mock.calls[0]![0]).toBe('/__functional/api/runs?limit=5');
    expect(await api.progress('r 1', 4)).toEqual({ run: {}, events: [], next: 4 });
    expect(fetcher.mock.calls[1]![0]).toBe('/__functional/api/runs/r%201?after=4');
    expect(await api.progress('gone', 0)).toBeNull();
  });

  it.each([
    [409, { error: 'A run is already going.', active: 'r9' }, 'busy', 'r9'],
    [403, { error: 'The dev server restarted. Reload this page.' }, 'forbidden', undefined],
    [400, { error: 'bad' }, 'invalid', undefined],
    [415, {}, 'invalid', undefined],
    [500, {}, 'failed', undefined],
  ])('turns %i into a %s error', async (status, body, kind, active) => {
    const { api } = runner(() => answer(status, body));
    const error = await api.start({ specs: [], grep: null, headed: false, rebuild: false }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FunctionalRunnerError);
    expect(error).toMatchObject({ kind, active });
  });

  it('says the dev server is not answering when fetch fails', async () => {
    const { api } = runner(() => { throw new TypeError('Failed to fetch'); });
    await expect(api.runs()).rejects.toMatchObject({ kind: 'offline', message: OFFLINE });
  });

  it('reports a missing runner when start gets 404, and survives a body that is not JSON', async () => {
    const { api } = runner(() => new Response('<html>', { status: 404 }));
    await expect(api.start({ specs: [], grep: null, headed: false, rebuild: false })).rejects.toMatchObject({ kind: 'failed' });
  });

  it('cancels and builds report links', async () => {
    const { fetcher, api } = runner(() => answer(202, { run: {} }));
    await api.cancel('r1');
    expect(fetcher.mock.calls[0]![0]).toBe('/__functional/api/runs/r1/cancel');
    expect(fetcher.mock.calls[0]![1]!.method).toBe('POST');
    expect(api.reportUrl('20261216T101530Z-abc123')).toBe('/__functional/reports/20261216T101530Z-abc123/');
  });
});
