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
    const res = await handleCiSuites(req(`Bearer ${TOKEN}`), { rpc, signedUrl });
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
    const deps = { rpc: vi.fn(async () => null), signedUrl: vi.fn() };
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
    const res = await handleCiSuites(req(`Bearer ${TOKEN}`), { rpc: async () => { throw new Error('down'); }, signedUrl: vi.fn() });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('Could not read the suites. Try again in a minute.');
  });
});
