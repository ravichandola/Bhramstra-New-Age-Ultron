// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TransportRequest } from './auth.ts';
import { isRedirectStatus, resolveRedirectHop, type RedirectStatus } from './redirects.ts';

const baseSettings: TransportRequest['settings'] = {
  followRedirects: true,
  maxRedirects: 10,
  timeouts: { connectMs: 1_000, headersMs: 2_000, totalMs: 5_000 },
};

const req = (over: Partial<TransportRequest> = {}): TransportRequest => ({
  method: 'POST',
  url: 'https://api.example.test/start',
  headers: [
    ['Authorization', 'Bearer secret-token'],
    ['Cookie', 'sid=secret-cookie'],
    ['X-Api-Key', 'secret-key'],
    ['Accept', 'application/json'],
    ['Content-Type', 'application/json'],
  ],
  body: { kind: 'raw', mime: 'application/json', text: '{"ok":true}' },
  settings: baseSettings,
  ...over,
});

describe('redirect engine (WB-EXE-03)', () => {
  it.each<[RedirectStatus, string, string, boolean]>([
    [301, 'POST', 'GET', true],
    [301, 'PUT', 'PUT', false],
    [301, 'GET', 'GET', false],
    [302, 'POST', 'GET', true],
    [302, 'DELETE', 'DELETE', false],
    [303, 'POST', 'GET', true],
    [303, 'PUT', 'GET', true],
    [303, 'HEAD', 'HEAD', false],
    [307, 'POST', 'POST', false],
    [307, 'PUT', 'PUT', false],
    [308, 'POST', 'POST', false],
    [308, 'PATCH', 'PATCH', false],
  ])('handles %i on %s -> %s (dropBody=%s)', (status, method, expectedMethod, dropBody) => {
    expect(isRedirectStatus(status)).toBe(true);
    const input = req({ method, body: method === 'GET' || method === 'HEAD' ? undefined : req().body });
    const step = resolveRedirectHop(input, status, [['Location', '/next']]);
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    expect(step.url).toBe('https://api.example.test/next');
    expect(step.methodAfter).toBe(expectedMethod);
    expect(step.crossOrigin).toBe(false);
    if (dropBody) {
      expect(step.nextRequest.body).toBeUndefined();
      expect(step.droppedHeaders).toContain('Content-Type');
    } else if (input.body) {
      expect(step.nextRequest.body).toEqual(input.body);
    }
    expect(step.nextRequest.headers.some(([k]) => k === 'Authorization')).toBe(true);
  });

  it('drops Authorization, Cookie, Cookie2, Host, and credential-named headers on cross-origin redirect', () => {
    const step = resolveRedirectHop(
      req({ headers: [...req().headers, ['Cookie2', 'v=1'], ['Host', 'api.example.test']] }),
      307,
      [['Location', 'https://other.example.test/dest']],
    );
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    expect(step.crossOrigin).toBe(true);
    expect(step.droppedHeaders).toEqual(expect.arrayContaining(['Authorization', 'Cookie', 'Cookie2', 'Host', 'X-Api-Key']));
    expect(step.nextRequest.headers.map(([k]) => k)).toEqual(['Accept', 'Content-Type']);
  });

  it('rejects control characters inside Location header', () => {
    expect(resolveRedirectHop(req(), 302, [['Location', 'https://api.example.test/a\nb']])).toEqual({ ok: false, code: 'invalid_redirect_location' });
  });

  it('refuses HTTPS -> HTTP downgrade unless allowDowngrade is true', () => {
    const blocked = resolveRedirectHop(req(), 302, [['Location', 'http://api.example.test/plain']]);
    expect(blocked).toEqual({ ok: false, code: 'redirect_downgrade' });

    const allowed = resolveRedirectHop(req({ settings: { ...baseSettings, allowDowngrade: true } }), 302, [['Location', 'http://api.example.test/plain']]);
    expect(allowed.ok).toBe(true);
  });

  it('refuses missing/invalid Location and non-repeatable 307/308 bodies', () => {
    expect(resolveRedirectHop(req(), 302, [])).toEqual({ ok: false, code: 'invalid_redirect_location' });
    expect(resolveRedirectHop(req(), 302, [['Location', 'ftp://api.example.test/x']])).toEqual({ ok: false, code: 'invalid_redirect_location' });
    expect(resolveRedirectHop(req({ body: { kind: 'binary', fileRef: 'a.bin' } }), 307, [['Location', '/next']]))
      .toEqual({ ok: false, code: 'non_repeatable_body' });
  });

  it('drops framing/digest body headers on POST -> GET, strips fragments, and normalizes default ports', () => {
    const step = resolveRedirectHop(
      req({
        headers: [
          ['Authorization', 'Bearer keep-me'],
          ['Content-Type', 'application/json'],
          ['Content-MD5', 'abc=='],
          ['Transfer-Encoding', 'chunked'],
          ['Repr-Digest', 'sha-256=:xyz=:'],
        ],
      }),
      303,
      [['Location', 'https://api.example.test:443/done#frag']],
    );
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    expect(step.crossOrigin).toBe(false);
    expect(step.url).toBe('https://api.example.test/done');
    expect(step.droppedHeaders).toEqual(expect.arrayContaining(['Content-Type', 'Content-MD5', 'Transfer-Encoding', 'Repr-Digest']));
    expect(step.nextRequest.headers).toEqual([['Authorization', 'Bearer keep-me']]);
  });
});
