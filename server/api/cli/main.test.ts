// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runReportSchema } from '@bhramastra/api-contracts';
import { runCli, type CliDeps } from './main.ts';
import { SECRET_VALUE, ids, samplePackInput, startServer, writePackDir, type Fixture } from './testkit.ts';

let server: Fixture;
beforeAll(async () => { server = await startServer(); });
afterAll(async () => { await server.close(); });

function harness(env: Record<string, string | undefined> = {}, extra: Partial<CliDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const deps: CliDeps = { env, stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...extra };
  return { deps, out, err, all: () => [...out, ...err].join('') };
}

describe('exit codes', () => {
  type Case = { name: string; setup: () => { argv: string[]; env?: Record<string, string> }; code: number; mentions?: string; noRequests?: boolean };
  const dir = (opts: Parameters<typeof samplePackInput>[1] = {}, mutate?: (f: Record<string, string>) => void) => writePackDir(samplePackInput(server.origin, opts), mutate);

  const cases: Case[] = [
    { name: 'a passing suite', code: 0, setup: () => ({ argv: ['run', dir()] }) },
    { name: 'a failing assertion', code: 1, setup: () => ({ argv: ['run', dir({ assertions: [{ type: 'status', op: 'eq', value: 201 }] })] }) },
    { name: 'a server error with no checks', code: 1, setup: () => ({ argv: ['run', dir({ path: '/fail', assertions: [] })] }) },
    { name: 'a lost POST (outcome unknown)', code: 1, setup: () => ({ argv: ['run', dir({ path: '/drop', method: 'POST' })] }) },
    { name: 'a missing secret', code: 2, mentions: 'shop_token', noRequests: true, setup: () => ({ argv: ['run', dir({ withSecret: true })] }) },
    { name: 'an unapproved suite', code: 2, mentions: 'approv', noRequests: true, setup: () => ({ argv: ['run', dir({ approved: false })] }) },
    { name: 'an unapproved suite with --allow-unapproved', code: 0, mentions: 'WARNING', setup: () => ({ argv: ['run', dir({ approved: false }), '--allow-unapproved'] }) },
    { name: 'a pack with a bearer token in it', code: 2, noRequests: true, setup: () => ({ argv: ['run', dir({}, (f) => { const k = `requests/${ids.req}.json`; f[k] = f[k]!.replace('"headers": []', '"headers": [{"key":"Authorization","value":"Bearer abcdefghijklmnop1234","enabled":true}]'); })] }) },
    { name: 'a folder that is not a pack', code: 2, setup: () => ({ argv: ['run', mkdtempSync(join(tmpdir(), 'bhx-empty-'))] }) },
    { name: 'a missing path', code: 2, setup: () => ({ argv: ['run', '/no/such/pack'] }) },
    { name: 'an unknown option', code: 2, mentions: '--bogus', setup: () => ({ argv: ['run', dir(), '--bogus'] }) },
    { name: 'a token given as an argument', code: 2, mentions: 'BHRAMASTRA_CI_TOKEN', setup: () => ({ argv: ['run', dir(), '--token', 'x'] }) },
    { name: '--publish without a token', code: 2, mentions: 'BHRAMASTRA_CI_TOKEN', noRequests: true, setup: () => ({ argv: ['run', dir(), '--publish'] }) },
    { name: 'no command', code: 0, setup: () => ({ argv: [] }) },
    { name: '--help', code: 0, mentions: 'Exit codes', setup: () => ({ argv: ['--help'] }) },
    { name: 'pack check on a clean pack', code: 0, setup: () => ({ argv: ['pack', 'check', dir()] }) },
  ];

  it.each(cases)('$name exits $code', async ({ setup, code, mentions, noRequests }) => {
    const { argv, env } = setup();
    const before = server.hits.length;
    const h = harness(env ?? {});
    expect(await runCli(argv, h.deps)).toBe(code);
    if (mentions) expect(h.all()).toContain(mentions);
    if (noRequests) expect(server.hits.length).toBe(before);
  });

  it('exits 3 when the tool itself fails', async () => {
    const h = harness({}, { runSuite: async () => { throw new Error(`boom ${SECRET_VALUE}`); } });
    expect(await runCli(['run', writePackDir(samplePackInput(server.origin))], h.deps)).toBe(3);
    expect(h.all()).not.toContain(SECRET_VALUE);
  });
});

describe('pack check', () => {
  it('fails on a bearer token and names the file and key', async () => {
    const dir = writePackDir(samplePackInput(server.origin), (f) => {
      const k = `requests/${ids.req}.json`;
      f[k] = f[k]!.replace('"headers": []', '"headers": [{"key":"Authorization","value":"Bearer abcdefghijklmnop1234","enabled":true}]');
    });
    const h = harness();
    expect(await runCli(['pack', 'check', dir], h.deps)).toBe(2);
    expect(h.err.join('')).toContain(`requests/${ids.req}.json: Authorization`);
    expect(h.all()).not.toContain('abcdefghijklmnop1234');
  });
});

describe('a failing run writes reports', () => {
  it('marks the failed check in JUnit and the JSON report, and publishes nothing', async () => {
    const dir = writePackDir(samplePackInput(server.origin, { assertions: [{ type: 'status', op: 'eq', value: 201 }] }));
    const out = mkdtempSync(join(tmpdir(), 'bhx-out-'));
    const h = harness();
    const code = await runCli(['run', dir, '--junit', join(out, 'junit.xml'), '--json', join(out, 'report.json')], h.deps);
    expect(code).toBe(1);
    expect(readFileSync(join(out, 'junit.xml'), 'utf8')).toMatch(/<failure message="[^"]*" type="failure"\/>/);
    const report = runReportSchema.parse(JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')));
    expect(report.outcome).toBe('failed');
    expect(report.totals.failed).toBe(1);
  });
});

describe('secrets', () => {
  it('sends the secret from BHRAMASTRA_SECRET_<NAME> and never writes it anywhere', async () => {
    const dir = writePackDir(samplePackInput(server.origin, { withSecret: true, path: '/echo', assertions: [{ type: 'status', op: 'eq', value: 200 }, { type: 'jsonPath', path: '$.seen', op: 'exists' }] }));
    const out = mkdtempSync(join(tmpdir(), 'bhx-out-'));
    const fetchSpy = vi.fn(async () => new Response(null, { status: 200 }));
    const h = harness({ BHRAMASTRA_SECRET_SHOP_TOKEN: SECRET_VALUE, BHRAMASTRA_CI_TOKEN: 'bhci_canarytoken0123', BHRAMASTRA_API_URL: 'https://x.test' }, { fetch: fetchSpy as never });
    const code = await runCli(['run', dir, '--junit', join(out, 'j.xml'), '--json', join(out, 'r.json'), '--publish'], h.deps);
    expect(code).toBe(0);
    for (const file of ['j.xml', 'r.json']) expect(readFileSync(join(out, file), 'utf8')).not.toContain(SECRET_VALUE);
    expect(h.all()).not.toContain(SECRET_VALUE);
    expect(h.all()).not.toContain('bhci_canarytoken0123');
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x.test/functions/v1/ci-api-publish');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer bhci_canarytoken0123');
    expect(String(init.body)).not.toContain(SECRET_VALUE);
    expect(String(init.body)).not.toContain('bhci_');
  });

  it('reports a failed publish as exit 3 when the tests passed, and keeps exit 1 when they failed', async () => {
    const failing = vi.fn(async () => new Response('no', { status: 500 }));
    const env = { BHRAMASTRA_CI_TOKEN: 'bhci_x'.padEnd(20, 'a'), BHRAMASTRA_API_URL: 'https://x.test' };
    expect(await runCli(['run', writePackDir(samplePackInput(server.origin)), '--publish'], harness(env, { fetch: failing as never }).deps)).toBe(3);
    const bad = writePackDir(samplePackInput(server.origin, { assertions: [{ type: 'status', op: 'eq', value: 404 }] }));
    expect(await runCli(['run', bad, '--publish'], harness(env, { fetch: failing as never }).deps)).toBe(1);
  });
});

describe('data rows and outcome rules', () => {
  it('runs once per row and never sends a lost POST again', async () => {
    const before = server.hits.length;
    const dir = writePackDir(samplePackInput(server.origin, { path: '/drop', method: 'POST', data: { columns: ['n'], rows: [{ n: '1' }, { n: '2' }] }, onFail: 'continue' }));
    const out = mkdtempSync(join(tmpdir(), 'bhx-out-'));
    const h = harness();
    expect(await runCli(['run', dir, '--json', join(out, 'r.json')], h.deps)).toBe(1);
    const report = runReportSchema.parse(JSON.parse(readFileSync(join(out, 'r.json'), 'utf8')));
    expect(report.rows).toHaveLength(2);
    expect(report.totals.unknown).toBe(2);
    expect(server.hits.length - before).toBe(2);
  });
});
