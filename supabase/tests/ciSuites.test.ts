// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { handleCiSuites, sha256Hex } from '../functions/_shared/ciSuites';

const TOKEN = `bhci_${'ab'.repeat(32)}`;
const req = (auth?: string, method = 'GET') =>
  new Request('https://x.supabase.co/functions/v1/ci-suites', { method, headers: auth ? { authorization: auth } : {} });

const RESULT = () => ({
  workspace: { id: 'w1', name: 'Acme QA' },
  suites: [{ id: 's1', name: 'Checkout', testCases: [
    { id: 'tc-1', recording: { session: {} }, recordingPath: null },
    { id: 'tc-2', recording: null, recordingPath: 'w1/test-cases/tc-2.json' },
  ] }],
});

describe('ci-suites Edge Function', () => {
  it('hashes the token like the database does', async () => {
    expect(await sha256Hex(TOKEN)).toBe(createHash('sha256').update(TOKEN).digest('hex'));
  });

  it('sends only the hash, and turns recording files into short-lived links', async () => {
    const rpc = vi.fn(async () => RESULT());
    const signedUrl = vi.fn(async (path: string) => `https://signed/${path}`);
    const res = await handleCiSuites(req(`Bearer ${TOKEN}`), { rpc, signedUrl, blocks: vi.fn(), file: vi.fn() });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(rpc).toHaveBeenCalledWith(createHash('sha256').update(TOKEN).digest('hex'));
    const body = await res.json();
    expect(body.suites[0].testCases).toEqual([
      { id: 'tc-1', recording: { session: {} } },
      { id: 'tc-2', recording: null, recordingUrl: 'https://signed/w1/test-cases/tc-2.json' },
    ]);
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it('refuses a missing, malformed, unknown or revoked token in plain words', async () => {
    const deps = { rpc: vi.fn(async () => null), signedUrl: vi.fn(), blocks: vi.fn(), file: vi.fn() };
    const missing = await handleCiSuites(req(), deps);
    expect(missing.status).toBe(401);
    expect((await missing.json()).error).toMatch(/Send a CI token in the header Authorization: Bearer/);
    expect((await handleCiSuites(req('Bearer not-a-token'), deps)).status).toBe(401);
    expect(deps.rpc).not.toHaveBeenCalled();
    const revoked = await handleCiSuites(req(`Bearer ${TOKEN}`), deps);
    expect(revoked.status).toBe(401);
    expect((await revoked.json()).error).toBe('This CI token is not valid or was revoked. Ask an owner or admin for a new one.');
    expect((await handleCiSuites(req(`Bearer ${TOKEN}`, 'DELETE'), deps)).status).toBe(405);
  });

  it('says to try again when the database cannot be reached', async () => {
    const res = await handleCiSuites(req(`Bearer ${TOKEN}`), { rpc: async () => { throw new Error('down'); }, signedUrl: vi.fn(), blocks: vi.fn(), file: vi.fn() });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('Could not read the suites. Try again in a minute.');
  });

  const step = { expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'passed', included: true, edited: false };
  const recording = (id: string, label: string) => ({
    session: { id: 'sess', entryRoute: '/', startedAt: 0 }, checkpoints: [],
    actions: [{ id, sessionId: 'sess', step: 1, kind: 'click', label, selector: `#${id}`, timestamp: 1, durationMs: 0, result: '' }],
  });
  const block = (id: string, actionId: string) => ({
    id, name: id, steps: [{ ...step, id: `bs-${id}`, step: 1, actionId, action: id }], recording: recording(actionId, id), recording_path: null,
  });
  const composed = (tc: object) => ({ workspace: { id: 'w1', name: 'Acme QA' }, suites: [{ id: 's1', testCases: [tc] }] });

  it('gives a CI job plain steps: each block step is replaced by its steps and their recording', async () => {
    const blocks = vi.fn(async () => [block('login', 'a-in'), block('pay', 'a-pay')]);
    const res = await handleCiSuites(req(`Bearer ${TOKEN}`), {
      signedUrl: vi.fn(), blocks,
      file: vi.fn(async () => recording('a-own', 'Open cart')),
      rpc: async () => composed({
        id: 'tc-1', recording: null, recordingPath: 'w1/test-cases/tc-1.json',
        steps: [
          { ...step, id: 's-in', blockId: 'login', action: 'Run block "login"' },
          { ...step, id: 's-own', actionId: 'a-own', action: 'Open cart' },
          { ...step, id: 's-pay', blockId: 'pay', action: 'Run block "pay"' },
        ],
      }),
    });
    expect(blocks).toHaveBeenCalledWith('w1', ['login', 'pay']);
    const [tc] = (await res.json()).suites[0].testCases;
    expect(tc.steps.map((s: { actionId: string }) => s.actionId)).toEqual(['a-in~s-in', 'a-own', 'a-pay~s-pay']);
    expect(tc.steps.some((s: { blockId?: string }) => s.blockId)).toBe(false);
    expect(tc.recording.actions.map((a: { id: string }) => a.id)).toEqual(['a-own', 'a-in~s-in', 'a-pay~s-pay']);
    expect(tc).not.toHaveProperty('recordingPath');
    expect(tc).not.toHaveProperty('recordingUrl');
  });

  it('makes a run fail at a block that was deleted, instead of skipping its steps', async () => {
    const res = await handleCiSuites(req(`Bearer ${TOKEN}`), {
      signedUrl: vi.fn(), file: vi.fn(), blocks: async () => [],
      rpc: async () => composed({ id: 'tc-1', recording: recording('a-own', 'Open cart'), steps: [{ ...step, id: 's-in', blockId: 'gone', action: 'Run block "login"' }] }),
    });
    const [tc] = (await res.json()).suites[0].testCases;
    expect(tc.steps[0].action).toMatch(/Missing block/);
  });

  describe('a stored path that leaves the workspace', () => {
    const FOREIGN = 'w1/test-cases/../../w2/test-cases/x.json';

    // A URL parser drops tabs and line breaks before it resolves `..`, so these reach w2 just the same.
    for (const path of [FOREIGN, 'w1/test-cases/.\t./.\t./w2/test-cases/x.json', 'w1/test-cases/.\n./.\r./w2/test-cases/x.json']) {
      it(`gets no link for a case recording outside the workspace: ${JSON.stringify(path)}`, async () => {
        const signedUrl = vi.fn(async (p: string) => `https://signed/${p}`);
        const res = await handleCiSuites(req(`Bearer ${TOKEN}`), {
          signedUrl, blocks: vi.fn(), file: vi.fn(),
          rpc: async () => composed({ id: 'tc-1', recording: null, recordingPath: path }),
        });
        expect(res.status).toBe(200);
        expect(signedUrl).not.toHaveBeenCalled();
        const [tc] = (await res.json()).suites[0].testCases;
        expect(tc.recordingUrl ?? null).toBeNull();
        expect(tc).not.toHaveProperty('recordingPath');
      });
    }

    it('never reads a block recording outside the workspace, and fails the run at that block', async () => {
      const file = vi.fn(async () => recording('x', 'Foreign'));
      const res = await handleCiSuites(req(`Bearer ${TOKEN}`), {
        signedUrl: vi.fn(), file,
        blocks: async () => [{ ...block('login', 'a-in'), recording: null, recording_path: 'w1/blocks/.\t./.\t./w2/blocks/login.json' }],
        rpc: async () => composed({ id: 'tc-1', recording: recording('a-own', 'Open cart'), steps: [{ ...step, id: 's-in', blockId: 'login', action: 'Run block "login"' }] }),
      });
      expect(res.status).toBe(200);
      expect(file).not.toHaveBeenCalled();
      const [tc] = (await res.json()).suites[0].testCases;
      expect(tc.steps[0].action).toMatch(/Missing block/);
    });

    it('expands a case that uses blocks without reading its foreign recording', async () => {
      const file = vi.fn(async () => recording('x', 'Foreign'));
      const res = await handleCiSuites(req(`Bearer ${TOKEN}`), {
        signedUrl: vi.fn(), file,
        blocks: async () => [block('login', 'a-in')],
        rpc: async () => composed({ id: 'tc-1', recording: null, recordingPath: FOREIGN, steps: [{ ...step, id: 's-in', blockId: 'login', action: 'Run block "login"' }] }),
      });
      expect(res.status).toBe(200);
      expect(file).not.toHaveBeenCalled();
      const [tc] = (await res.json()).suites[0].testCases;
      expect(tc.steps.map((s: { actionId: string }) => s.actionId)).toEqual(['a-in~s-in']);
    });
  });
});
