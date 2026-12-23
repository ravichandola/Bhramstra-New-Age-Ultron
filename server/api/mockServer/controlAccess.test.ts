// @vitest-environment node
import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { controlAllowed, normalizeControlOrigin } from './controlAccess.ts';
import { startLocalMockServer, type LocalMockServerHandle } from './httpServer.ts';

const allowed = new Set(['http://localhost:5174']);

describe('controlAllowed', () => {
  it('allows a caller with no Origin (CLI) and a listed origin', () => {
    expect(controlAllowed({ host: '127.0.0.1:4010' }, allowed, '127.0.0.1')).toBe(true);
    expect(controlAllowed({}, allowed, '127.0.0.1')).toBe(true);
    expect(controlAllowed({ host: 'localhost:4010', origin: 'http://localhost:5174' }, allowed, '127.0.0.1')).toBe(true);
    expect(controlAllowed({ host: '[::1]:4010' }, allowed, '::1')).toBe(true);
  });

  it('refuses other origins, including other localhost ports and the opaque origin', () => {
    for (const origin of ['https://evil.example', 'http://localhost:3000', 'https://localhost:5174', 'null', '']) {
      expect(controlAllowed({ host: '127.0.0.1:4010', origin }, allowed, '127.0.0.1'), origin).toBe(false);
    }
  });

  it('refuses a domain name in Host (DNS rebinding), even without an Origin', () => {
    expect(controlAllowed({ host: 'rebind.evil.example:4010' }, allowed, '127.0.0.1')).toBe(false);
    expect(controlAllowed({ host: 'localhost.evil.example' }, allowed, '127.0.0.1')).toBe(false);
    expect(controlAllowed({ host: 'bad host' }, allowed, '127.0.0.1')).toBe(false);
    expect(controlAllowed({ host: 'devbox:4010' }, allowed, 'devbox')).toBe(true);
    expect(controlAllowed({ host: '192.168.1.5:4010' }, allowed, '0.0.0.0')).toBe(true);
  });
});

describe('normalizeControlOrigin', () => {
  it('keeps an origin and drops a trailing slash', () => {
    expect(normalizeControlOrigin(' https://console.example.com/ ')).toBe('https://console.example.com');
  });

  it.each(['', '*', 'null', 'console.example.com', 'https://a.example/path', 'file:///tmp', 'https://u:p@a.example'])('rejects %s', (value) => {
    expect(() => normalizeControlOrigin(value)).toThrow(/not an allowed origin/);
  });
});

describe('control endpoints over HTTP', () => {
  let handle: LocalMockServerHandle | null = null;
  afterEach(async () => {
    await handle?.close();
    handle = null;
  });

  const call = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
    new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: handle!.port, method, path, headers }, (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
      });
      req.on('error', reject);
      req.end(body);
    });

  const evil = { origin: 'https://evil.example' };

  it.each([
    ['GET', '/__bhramastra__/status'],
    ['GET', '/__bhramastra__/history'],
    ['GET', '/__bhramastra__/state'],
    ['POST', '/__bhramastra__/config'],
    ['POST', '/__bhramastra__/reset'],
    ['OPTIONS', '/__bhramastra__/config'],
  ])('refuses %s %s from another website, without CORS headers', async (method, path) => {
    handle = await startLocalMockServer({ port: 0, skipRealDelay: true });
    const res = await call(method, path, evil);
    expect(res.status).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('changes nothing for a refused reset or config', async () => {
    handle = await startLocalMockServer({ port: 0, skipRealDelay: true });
    await call('POST', '/mock/payment-api/payments', {}, '{}');
    await call('POST', '/__bhramastra__/reset', evil);
    await call('POST', '/__bhramastra__/config', { ...evil, 'content-type': 'text/plain' }, '{}');
    expect(handle.getHistory()).toHaveLength(1);
  });

  it('serves the local Console and an approved origin', async () => {
    handle = await startLocalMockServer({ port: 0, skipRealDelay: true, allowedOrigins: ['https://console.example.com/'] });
    for (const origin of ['http://localhost:5174', 'https://console.example.com']) {
      const preflight = await call('OPTIONS', '/__bhramastra__/config', { origin });
      expect(preflight.status).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe(origin);
      const res = await call('GET', '/__bhramastra__/history', { origin });
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  it('refuses a rebound host name', async () => {
    handle = await startLocalMockServer({ port: 0, skipRealDelay: true });
    expect((await call('GET', '/__bhramastra__/history', { host: 'rebind.evil.example' })).status).toBe(403);
  });

  it('leaves the mocked API open to the application under test', async () => {
    handle = await startLocalMockServer({ port: 0, skipRealDelay: true });
    const res = await call('POST', '/mock/payment-api/payments', { origin: 'http://localhost:3000', host: 'api.test.internal' }, '{}');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('does not start with an unusable allowed origin', async () => {
    await expect(startLocalMockServer({ port: 0, allowedOrigins: ['*'] })).rejects.toThrow(/not an allowed origin/);
  });
});
