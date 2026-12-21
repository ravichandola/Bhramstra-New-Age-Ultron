// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWorkbenchFixtureServer, type WorkbenchFixtureServer } from '@bhramastra/api-testing';
import { createInMemoryKeyring, createUnavailableKeyring } from '@bhramastra/api-node';
import type { ExecutionEvent } from '@bhramastra/api-contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startScanCompanionServer, type CompanionServerHandle } from '../companion.ts';

// The companion starts slowly on a busy machine (it loads the PDF reader for /v1/health).
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const TOKEN = 'api-routes-test-token';
const ID = (n: number) => `3b241101-e2bb-4255-8caf-${String(n).padStart(12, '0')}`;
const USER = ID(901);
const WORKSPACE = ID(902);

let fixture: WorkbenchFixtureServer;
let companion: CompanionServerHandle;
let dataDir: string;
const keyring = createInMemoryKeyring();
let holdServer: Server;
let holdOrigin = '';
const holdClosed: string[] = [];
const holdOpened: string[] = [];

beforeAll(async () => {
  fixture = await startWorkbenchFixtureServer();
  holdServer = createServer((req, res) => {
    if (req.url === '/to-fixture') { res.writeHead(302, { Location: `${fixture.origin}/echo` }).end(); return; }
    holdOpened.push(req.url ?? '');
    res.once('close', () => holdClosed.push(req.url ?? ''));
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.write('started\n');
  });
  await new Promise<void>((ok) => holdServer.listen(0, '127.0.0.1', ok));
  holdOrigin = `http://127.0.0.1:${(holdServer.address() as { port: number }).port}`;
});
afterAll(async () => {
  await fixture.close();
  holdServer.closeAllConnections();
  await new Promise((ok) => holdServer.close(ok));
});
beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'bh-api-'));
  companion = await startScanCompanionServer({
    port: 0, pairingToken: TOKEN, allowedExtensionOrigin: EXT, buildId: 'test',
    allowedOriginsFile: join(dataDir, 'allowed.json'), runsDir: join(dataDir, 'runs'), authDir: join(dataDir, 'auth'),
    api: { dataDir, keyring },
  });
});
afterEach(async () => {
  await companion.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const headers = (extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', 'X-Bhramastra-Extension-Origin': EXT, ...extra,
});

function definition(url: string, patch: Record<string, unknown> = {}) {
  return {
    id: 'r', revision: 1, method: 'GET', url, query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 2000, headersMs: 3000, totalMs: 5000 } },
    ...patch,
  };
}

function executeBody(executionId: string, url: string, approvedOrigins: string[], patch: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    protocol: 1, environmentId: 'env-1', approvedOrigins,
    execute: {
      type: 'BHRAMASTRA_WORKBENCH_EXECUTE', version: 1, executionId, userId: USER, workspaceId: WORKSPACE, variables: {},
      definition: definition(url, patch), ...extra,
    },
  };
}

const post = (path: string, body: unknown, extra: Record<string, string> = {}, signal?: AbortSignal) =>
  fetch(`${companion.baseUrl}${path}`, { method: 'POST', headers: headers(extra), body: JSON.stringify(body), ...(signal ? { signal } : {}) });

async function run(body: unknown): Promise<ExecutionEvent[]> {
  const response = await post('/v1/api/execute', body);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/x-ndjson');
  return (await response.text()).split('\n').filter(Boolean).map((line) => JSON.parse(line) as ExecutionEvent);
}

const preview = (events: ExecutionEvent[]) => JSON.parse(events.filter((e) => e.type === 'preview_chunk').map((e) => e.data.text).join('')) as
  { rawHeaders: string[]; target: string };

describe('companion /v1/api auth', () => {
  it('needs the token, the extension origin and a loopback host like every other route', async () => {
    const body = JSON.stringify(executeBody(ID(1), `${fixture.origin}/echo`, [fixture.origin]));
    expect((await fetch(`${companion.baseUrl}/v1/api/execute`, { method: 'POST', body })).status).toBe(401);
    expect((await fetch(`${companion.baseUrl}/v1/api/status`, { headers: { Authorization: 'Bearer wrong', 'X-Bhramastra-Extension-Origin': EXT } })).status).toBe(401);
    expect((await fetch(`${companion.baseUrl}/v1/api/execute`, {
      method: 'POST', body, headers: { ...headers(), 'X-Bhramastra-Extension-Origin': 'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba' },
    })).status).toBe(403);
  });

  it('refuses a caller that holds the token but is not the extension', async () => {
    const response = await fetch(`${companion.baseUrl}/v1/api/execute`, {
      method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(executeBody(ID(2), `${fixture.origin}/echo`, [fixture.origin])),
    });
    expect(response.status).toBe(403);
  });

  it('answers 404 for an unknown route and 405 for a wrong method', async () => {
    expect((await fetch(`${companion.baseUrl}/v1/api/nope`, { headers: headers() })).status).toBe(404);
    expect((await fetch(`${companion.baseUrl}/v1/api/execute`, { headers: headers() })).status).toBe(405);
  });

  it('is listed in the health capabilities', async () => {
    const health = await (await fetch(`${companion.baseUrl}/v1/health`, { headers: headers() })).json() as { capabilities: string[] };
    expect(health.capabilities).toContain('api-workbench');
  });
});

describe('POST /v1/api/execute', () => {
  it('streams ExecutionEvents as NDJSON and ends with one outcome', async () => {
    const events = await run(executeBody(ID(10), `${fixture.origin}/echo`, [fixture.origin]));
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(events[0]?.type).toBe('accepted');
    expect(events.at(-1)).toMatchObject({ type: 'completed', data: { outcome: 'response', status: 200 } });
    expect(events.filter((e) => e.type === 'timing').map((e) => e.data.phase)).toEqual(expect.arrayContaining(['tcp', 'ttfb', 'transfer']));
  });

  it('sends a header the browser runner cannot, and keeps cookies in a private file between sends', async () => {
    const first = await run(executeBody(ID(11), `${fixture.origin}/cookies`, [fixture.origin]));
    expect(first.at(-1)).toMatchObject({ type: 'completed' });
    const second = await run(executeBody(ID(12), `${fixture.origin}/echo`, [fixture.origin], {
      headers: [{ key: 'Host', value: 'override.example.test', enabled: true }],
    }));
    const raw = preview(second).rawHeaders;
    const at = (name: string) => raw[raw.findIndex((h) => h.toLowerCase() === name) + 1];
    expect(at('host')).toBe('override.example.test');
    expect(at('cookie')).toBe('[redacted]');
    const files = readdirSync(join(dataDir, 'cookies'));
    expect(files).toHaveLength(1);
    if (process.platform !== 'win32') expect(statSync(join(dataDir, 'cookies', files[0]!)).mode & 0o777).toBe(0o600);
    expect(JSON.stringify([first, second])).not.toContain('sample=1');
  });

  it('refuses a destination the extension did not approve, without connecting', async () => {
    const events = await run(executeBody(ID(13), `${fixture.origin}/echo`, ['http://127.0.0.1:9']));
    expect(events.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'config_error', code: 'destination_denied' } });
    expect(events.some((e) => e.type === 'headers')).toBe(false);
  });

  it('refuses a redirect to an origin that was not approved', async () => {
    const events = await run(executeBody(ID(14), `${holdOrigin}/to-fixture`, [holdOrigin], {
      settings: { followRedirects: true, maxRedirects: 3, timeouts: { connectMs: 2000, headersMs: 3000, totalMs: 5000 } },
    }));
    expect(events.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'config_error', code: 'redirect_not_approved' } });
  });

  it('follows an approved redirect and reports the hop', async () => {
    const events = await run(executeBody(ID(15), `${holdOrigin}/to-fixture`, [holdOrigin, fixture.origin], {
      settings: { followRedirects: true, maxRedirects: 3, timeouts: { connectMs: 2000, headersMs: 3000, totalMs: 5000 } },
    }));
    expect(events.filter((e) => e.type === 'redirect')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: 'completed', data: { status: 200 } });
  });

  it('applies the environment host allowlist', async () => {
    const events = await run(executeBody(ID(16), `${fixture.origin}/echo`, [fixture.origin], {}, { allowedHosts: ['only.example.test'] }));
    expect(events.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'config_error', code: 'destination_denied' } });
  });

  it('sends a multipart file given as an attachment', async () => {
    const bytes = Buffer.from('computer-runner-file');
    const events = await run(executeBody(ID(17), `${fixture.origin}/upload`, [fixture.origin], {
      method: 'POST',
      body: { kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'a.txt', enabled: true, contentType: 'text/plain' }] },
    }, { attachments: [{ partIndex: 0, fileName: 'a.txt', contentType: 'text/plain', size: bytes.length, dataBase64: bytes.toString('base64') }] }));
    const echo = JSON.parse(events.filter((e) => e.type === 'preview_chunk').map((e) => e.data.text).join('')) as { bodyBase64: string };
    expect(Buffer.from(echo.bodyBase64, 'base64').toString()).toContain('computer-runner-file');
  });

  it('rejects a body that is not a valid request, and one that is not JSON', async () => {
    expect((await post('/v1/api/execute', { protocol: 1 })).status).toBe(400);
    const notJson = await fetch(`${companion.baseUrl}/v1/api/execute`, { method: 'POST', headers: headers(), body: '{nope' });
    expect(notJson.status).toBe(400);
    const relative = await post('/v1/api/execute', executeBody(ID(18), `${fixture.origin}/echo`, [`${fixture.origin}/path`]));
    expect(relative.status).toBe(400);
  });

  it('refuses a second execution with the same id while the first runs', async () => {
    const controller = new AbortController();
    const first = await post('/v1/api/execute', executeBody(ID(19), `${holdOrigin}/hold-dup`, [holdOrigin]), {}, controller.signal);
    await first.body!.getReader().read();
    expect((await post('/v1/api/execute', executeBody(ID(19), `${fixture.origin}/echo`, [fixture.origin]))).status).toBe(409);
    controller.abort();
  });

  describe('secrets', () => {
    const bearer = { auth: { type: 'bearer', values: { token: { secret: 'api_token' } } } };

    it('reads a secret from the keyring by name and never puts its value in the stream', async () => {
      await keyring.set('bhramastra-workbench', `${USER}/${WORKSPACE}/api_token`, 'keyring-canary-4411');
      const events = await run(executeBody(ID(20), `${fixture.origin}/echo`, [fixture.origin], bearer));
      expect(events.at(-1)).toMatchObject({ type: 'completed', data: { status: 200 } });
      const raw = preview(events).rawHeaders;
      expect(raw[raw.findIndex((h) => h.toLowerCase() === 'authorization') + 1]).toBe('[redacted]');
      expect(JSON.stringify(events)).not.toContain('keyring-canary-4411');
    });

    it('is refused as a missing secret when it is not in the keyring, and nothing is sent', async () => {
      const events = await run(executeBody(ID(21), `${fixture.origin}/echo`, [fixture.origin], {
        auth: { type: 'bearer', values: { token: { secret: 'not_stored' } } },
      }));
      expect(events.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'config_error' } });
      expect(events.some((e) => e.type === 'headers')).toBe(false);
    });
  });
});

describe('cancel', () => {
  it('stops a send on POST /v1/api/cancel, saying that bytes were sent', async () => {
    const id = ID(30);
    const response = await post('/v1/api/execute', executeBody(id, `${holdOrigin}/hold-cancel`, [holdOrigin]));
    const reader = response.body!.getReader();
    await reader.read(); // the first event arrived
    await expect.poll(() => holdOpened.includes('/hold-cancel'), { timeout: 3000 }).toBe(true); // the send is under way
    const cancelled = await post('/v1/api/cancel', { protocol: 1, executionId: id });
    expect(await cancelled.json()).toEqual({ cancelled: true });
    const rest = new TextDecoder().decode((await reader.read()).value);
    const rest2 = rest + (await readAll(reader));
    const events = rest2.split('\n').filter(Boolean).map((line) => JSON.parse(line) as ExecutionEvent);
    expect(events.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'cancelled', sent: true } });
    expect(await (await post('/v1/api/cancel', { protocol: 1, executionId: id })).json()).toEqual({ cancelled: false });
  });

  it('stops the send when the connection closes, so the server stops waiting', async () => {
    const controller = new AbortController();
    const response = await post('/v1/api/execute', executeBody(ID(31), `${holdOrigin}/hold-close`, [holdOrigin]), {}, controller.signal);
    await response.body!.getReader().read();
    await expect.poll(() => holdOpened.includes('/hold-close'), { timeout: 3000 }).toBe(true);
    controller.abort();
    await expect.poll(() => holdClosed.includes('/hold-close'), { timeout: 3000 }).toBe(true);
    const status = await fetch(`${companion.baseUrl}/v1/health`, { headers: headers() });
    expect((await status.json() as { busy: boolean }).busy).toBe(false);
  });

  it('validates the cancel body', async () => {
    expect((await post('/v1/api/cancel', { protocol: 1, executionId: 'nope' })).status).toBe(400);
  });
});

async function readAll(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  let text = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return text;
    text += new TextDecoder().decode(chunk.value);
  }
}

describe('GET /v1/api/status', () => {
  it('reports the Computer runner capabilities and whether the keyring works', async () => {
    const status = await (await fetch(`${companion.baseUrl}/v1/api/status`, { headers: headers() })).json() as {
      capabilities: Record<string, unknown>; keyring: string;
    };
    expect(status.capabilities).toMatchObject({ runner: 'companion', forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true });
    expect(status.keyring).toBe('available');
  });

  it('says the keyring is unavailable with the stub', async () => {
    await companion.close();
    companion = await startScanCompanionServer({
      port: 0, pairingToken: TOKEN, allowedExtensionOrigin: EXT, buildId: 'test',
      allowedOriginsFile: join(dataDir, 'allowed.json'), runsDir: join(dataDir, 'runs'), authDir: join(dataDir, 'auth'),
      api: { dataDir, keyring: createUnavailableKeyring() },
    });
    const status = await (await fetch(`${companion.baseUrl}/v1/api/status`, { headers: headers() })).json() as { keyring: string };
    expect(status.keyring).toBe('unavailable');
  });
});
