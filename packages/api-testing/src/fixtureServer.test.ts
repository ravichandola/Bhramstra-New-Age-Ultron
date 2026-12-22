// @vitest-environment node
import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_OAUTH, startWorkbenchFixtureServer, type WorkbenchFixtureServer } from './fixtureServer.ts';

let fixture: WorkbenchFixtureServer;

beforeAll(async () => {
  fixture = await startWorkbenchFixtureServer();
});

afterAll(async () => {
  await fixture?.close();
});

describe('Workbench HTTP fixture', () => {
  it('echoes the exact target, repeated headers in order, and binary request bytes (WB-REQ-02)', async () => {
    const payload = Buffer.from([0x00, 0xff, 0x80, 0x41]);
    const url = new URL('/echo?tag=first&tag=second&space=a%20b', fixture.origin);
    const body = await new Promise<string>((resolve, reject) => {
      const outbound = request(url, {
        method: 'POST',
        headers: [
          'Host', url.host,
          'X-Order', 'First',
          'x-order', 'Second',
          'Content-Length', String(payload.length),
        ],
      }, async (response) => {
        try {
          response.setEncoding('utf8');
          let text = '';
          for await (const chunk of response) text += chunk;
          resolve(text);
        } catch (error) {
          reject(error);
        }
      });
      outbound.on('error', reject);
      outbound.end(payload);
    });

    const echo = JSON.parse(body);
    expect(echo).toMatchObject({
      method: 'POST',
      target: '/echo?tag=first&tag=second&space=a%20b',
      bodyBase64: payload.toString('base64'),
    });
    expect(echo.rawHeaders.slice(2, 6)).toEqual(['X-Order', 'First', 'x-order', 'Second']);
  });

  it('echoes multipart/form-data and binary uploads on /upload (WB-REQ-02)', async () => {
    const form = new FormData();
    form.append('note', 'hello world');
    form.append('file', new Blob([new Uint8Array([0x01, 0x02, 0x03])], { type: 'application/octet-stream' }), 'tiny.bin');
    const res = await fetch(`${fixture.origin}/upload`, { method: 'POST', body: form });
    expect(res.status).toBe(200);
    const json = await res.json() as { contentType: string; byteLength: number; bodyBase64: string };
    expect(json.contentType).toMatch(/^multipart\/form-data; boundary=/);
    const decoded = Buffer.from(json.bodyBase64, 'base64').toString('latin1');
    expect(decoded).toContain('name="note"');
    expect(decoded).toContain('hello world');
    expect(decoded).toContain('filename="tiny.bin"');
    expect(json.byteLength).toBeGreaterThan(0);
  });

  it('bounds the request bytes kept for echo', async () => {
    const response = await fetch(`${fixture.origin}/echo`, {
      method: 'POST',
      body: Buffer.alloc(1024 * 1024 + 1),
    });
    expect(response.status).toBe(413);
    await response.text();
  });

  it.each([301, 302, 303, 307, 308])('serves a %i redirect to the local echo endpoint (WB-EXE-03)', async (status) => {
    const response = await fetch(`${fixture.origin}/redirect/${status}`, { redirect: 'manual' });
    expect(response.status).toBe(status);
    expect(response.headers.get('Location')).toBe('/echo');
    await response.text();
  });

  it('serves /r/301-post, /r/loop, /r/chain/n, and /r/final redirect routes (WB-EXE-03)', async () => {
    const post301 = await fetch(`${fixture.origin}/r/301-post`, { method: 'POST', redirect: 'manual' });
    expect(post301.status).toBe(301);
    expect(post301.headers.get('Location')).toBe('/r/final');
    const loop = await fetch(`${fixture.origin}/r/loop`, { redirect: 'manual' });
    expect(loop.headers.get('Location')).toBe('/r/loop');
    const chain2 = await fetch(`${fixture.origin}/r/chain/2`, { redirect: 'manual' });
    expect(chain2.headers.get('Location')).toBe('/r/chain/1');
    const chain1 = await fetch(`${fixture.origin}/r/chain/1`, { redirect: 'manual' });
    expect(chain1.headers.get('Location')).toBe('/r/final');
    const finalRes = await fetch(`${fixture.origin}/r/final`);
    expect(finalRes.status).toBe(200);
    await finalRes.json();
  });

  it('returns repeated Set-Cookie headers (WB-EXE-04)', async () => {
    const response = await fetch(`${fixture.origin}/cookies`);
    expect(response.headers.getSetCookie()).toEqual([
      'sample=1; Path=/; HttpOnly',
      'view=compact; Path=/; SameSite=Lax',
    ]);
    await response.text();
  });

  it('streams the complete text body and serves the binary body (WB-RES-02)', async () => {
    const stream = await fetch(`${fixture.origin}/stream`);
    expect(stream.headers.get('Transfer-Encoding')).toBe('chunked');
    expect(await stream.text()).toBe('first\nsecond\n');

    const binary = await fetch(`${fixture.origin}/binary`);
    expect(binary.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(Buffer.from(await binary.arrayBuffer())).toEqual(Buffer.from([0x00, 0xff, 0x80, 0x41]));
  });

  it('serves the delayed response', async () => {
    const response = await fetch(`${fixture.origin}/delay/headers`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('headers delayed');
  });

  it('provides both an HTTP error response and a dropped connection (WB-EXE-07)', async () => {
    const response = await fetch(`${fixture.origin}/status/500`);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('fixture error');
    await expect(fetch(`${fixture.origin}/drop`, { method: 'POST', body: 'hello' })).rejects.toThrow();
  });

  it('closes its sockets and tolerates repeated teardown', async () => {
    const active = await startWorkbenchFixtureServer();
    try {
      const response = await fetch(`${active.origin}/stream`);
      expect(response.status).toBe(200);
      await expect(Promise.all([active.close(), active.close()])).resolves.toEqual([undefined, undefined]);
    } finally {
      await active.close();
    }
  });

  describe('OAuth 2.0 routes', () => {
    const form = (extra: Record<string, string> = {}) => new URLSearchParams({ grant_type: 'client_credentials', ...extra });
    const basic = `Basic ${Buffer.from(`${FIXTURE_OAUTH.clientId}:${FIXTURE_OAUTH.clientSecret}`).toString('base64')}`;
    const token = (init: RequestInit) => fetch(`${fixture.origin}/oauth/token`, { method: 'POST', ...init });

    it('issues a token to the fixture client by Basic header or in the body, and accepts it on the protected route', async () => {
      const first = await token({ headers: { Authorization: basic }, body: form({ scope: 'read' }) });
      const { access_token, scope } = await first.json() as { access_token: string; scope: string };
      expect(scope).toBe('read');
      const body = form({ client_id: FIXTURE_OAUTH.clientId, client_secret: FIXTURE_OAUTH.clientSecret });
      expect((await (await token({ body })).json() as { access_token: string }).access_token).not.toBe(access_token);
      expect((await fetch(`${fixture.origin}/oauth/protected`, { headers: { Authorization: `Bearer ${access_token}` } })).status).toBe(200);
    });

    it('issues tokens for the password grant with a refresh token, renews with it once per issue, and refuses a wrong password', async () => {
      const call = async (fields: Record<string, string>) => {
        const response = await token({ headers: { Authorization: basic }, body: new URLSearchParams(fields) });
        return { status: response.status, body: await response.json() as Record<string, string> };
      };
      const ok = await call({ grant_type: 'password', username: FIXTURE_OAUTH.username, password: FIXTURE_OAUTH.password, scope: 'read' });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ token_type: 'Bearer', scope: 'read', refresh_token: expect.stringContaining('fixture-refresh-') });
      expect(await call({ grant_type: 'password', username: FIXTURE_OAUTH.username, password: 'nope' })).toMatchObject({ status: 400, body: { error: 'invalid_grant' } });
      expect(await call({ grant_type: 'refresh_token', refresh_token: 'nope' })).toMatchObject({ status: 400, body: { error: 'invalid_grant' } });
      expect((await call({ grant_type: 'refresh_token', refresh_token: ok.body.refresh_token! })).status).toBe(200);
    });

    it('refuses a wrong client, another grant, and a missing or revoked token', async () => {
      expect((await token({ headers: { Authorization: 'Basic ' + Buffer.from('x:y').toString('base64') }, body: form() })).status).toBe(401);
      expect((await token({ headers: { Authorization: basic }, body: new URLSearchParams({ grant_type: 'password' }) })).status).toBe(400);
      expect((await fetch(`${fixture.origin}/oauth/protected`)).status).toBe(401);
      const { access_token } = await (await token({ headers: { Authorization: basic }, body: form() })).json() as { access_token: string };
      fixture.revokeTokens();
      expect((await fetch(`${fixture.origin}/oauth/protected`, { headers: { Authorization: `Bearer ${access_token}` } })).status).toBe(401);
      expect(fixture.issued.length).toBeGreaterThan(0);
    });
  });
});
