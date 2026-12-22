// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  applySetCookies, deleteCookie, isSameSite, matchCookies, parseSetCookie, redactCookieHeader, serializeCookieHeader,
} from './cookieJar.ts';

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const HTTPS_URL = new URL('https://api.example.com/v1/orders');

describe('RFC 6265 cookie jar (WB-EXE-04)', () => {
  it('parses attributes, honors Max-Age over Expires, and enforces SameSite=None + Secure', () => {
    const parsed = parseSetCookie('sid=canary-val; Path=/v1; Secure; HttpOnly; SameSite=Strict; Max-Age=60; Expires=Wed, 01 Jan 2020 00:00:00 GMT', HTTPS_URL, NOW);
    expect(parsed).toMatchObject({
      name: 'sid', value: 'canary-val', domain: 'api.example.com', hostOnly: true,
      path: '/v1', secure: true, httpOnly: true, sameSite: 'Strict', expiresAt: NOW + 60_000,
    });

    expect(parseSetCookie('a=1; SameSite=None', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('a=1; SameSite=None; Secure', HTTPS_URL, NOW)).not.toBeNull();
  });

  it('rejects foreign domains and public suffixes', () => {
    expect(parseSetCookie('a=1; Domain=other.com', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('a=1; Domain=co.uk', new URL('https://shop.co.uk/'), NOW)).toBeNull();
    const local = parseSetCookie('a=1; Domain=localhost', new URL('http://localhost:3000/'), NOW);
    expect(local?.domain).toBe('localhost');
  });

  it('matches longest path first, enforces Secure, expires/deletes cookies, and serializes header', () => {
    let jar = applySetCookies([], [
      'root=1; Path=/',
      'deep=2; Path=/v1',
      'sec=secret-cookie; Path=/; Secure',
      'gone=x; Path=/; Max-Age=0',
    ], HTTPS_URL, NOW);
    expect(jar.map((c) => c.name)).toEqual(['root', 'deep', 'sec']);
    expect(matchCookies(jar, HTTPS_URL, NOW).map((c) => c.name)).toEqual(['deep', 'root', 'sec']);
    expect(serializeCookieHeader(jar, HTTPS_URL, NOW)).toBe('deep=2; root=1; sec=secret-cookie');
    expect(serializeCookieHeader(jar, new URL('http://api.example.com/v1/orders'), NOW)).toBe('deep=2; root=1');

    jar = applySetCookies(jar, ['deep=; Path=/v1; Max-Age=-1'], HTTPS_URL, NOW);
    expect(jar.map((c) => c.name)).toEqual(['root', 'sec']);

    jar = deleteCookie(jar, { name: 'sec', domain: 'api.example.com', path: '/' });
    expect(jar.map((c) => c.name)).toEqual(['root']);
  });

  it('redacts cookie values cleanly (canary test)', () => {
    const header = 'sid=canary-secret-123; theme=dark-canary-456';
    const redacted = redactCookieHeader(header);
    expect(redacted).toBe('sid=[redacted]; theme=[redacted]');
    expect(redacted).not.toContain('canary-secret-123');
    expect(redacted).not.toContain('dark-canary-456');
  });

  it('rejects CTL/semicolon injection, trailing-dot PSL bypass, insecure Secure writes, and enforces SameSite option', () => {
    expect(parseSetCookie('bad\r\nname=1', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('good=1; evil=2', HTTPS_URL, NOW)?.value).toBe('1');
    expect(parseSetCookie('bad=val\x07ue', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('a=1; Domain=co.uk.', new URL('https://shop.co.uk./'), NOW)).toBeNull();
    expect(parseSetCookie('a=1; Domain=co.uk', new URL('https://shop.co.uk/'), NOW)).toBeNull();
    expect(parseSetCookie('a=1; Domain=127.0.0.1', new URL('http://127.0.0.1:8080/'), NOW)?.hostOnly).toBe(true);
    expect(parseSetCookie('sec=1; Secure', new URL('http://api.example.com/'), NOW)).toBeNull();

    const httpsJar = applySetCookies([], ['sid=good; Path=/; Secure'], HTTPS_URL, NOW);
    const afterHttpAttack = applySetCookies(httpsJar, ['sid=evil; Path=/'], new URL('http://api.example.com/'), NOW);
    expect(afterHttpAttack[0]?.value).toBe('good');

    const unsafeStored = [...httpsJar, { ...httpsJar[0]!, name: 'x', value: '1; admin=1\r\nX-Bad: 1' }];
    expect(serializeCookieHeader(unsafeStored, HTTPS_URL, NOW)).toBe('sid=good');

    const strictJar = applySetCookies([], ['s=1; Path=/; SameSite=Strict', 'l=2; Path=/; SameSite=Lax', 'n=3; Path=/; SameSite=None; Secure'], HTTPS_URL, NOW);
    expect(matchCookies(strictJar, HTTPS_URL, NOW, { site: 'cross-site' }).map((c) => c.name)).toEqual(['n']);
    expect(matchCookies(strictJar, HTTPS_URL, NOW, { site: 'cross-site-top-level-get' }).map((c) => c.name)).toEqual(['l', 'n']);
  });

  it('rejects non-Latin1 values and CTLs in attributes, and enforces __Secure- / __Host- prefixes', () => {
    expect(parseSetCookie('bad=uni\u2603', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('bad=1; Path=/a\x07b', HTTPS_URL, NOW)).toBeNull();

    expect(parseSetCookie('__Secure-sid=1; Path=/', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('__Secure-sid=1; Path=/; Secure', HTTPS_URL, NOW)).not.toBeNull();

    expect(parseSetCookie('__Host-sid=1; Path=/', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('__Host-sid=1; Path=/; Secure; Domain=api.example.com', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('__Host-sid=1; Path=/v1; Secure', HTTPS_URL, NOW)).toBeNull();
    expect(parseSetCookie('__Host-sid=1; Path=/; Secure', HTTPS_URL, NOW)).toMatchObject({
      name: '__Host-sid', hostOnly: true, path: '/', secure: true,
    });
  });

  it('evaluates schemeful same-site using the bundled public suffix list', () => {
    expect(isSameSite(new URL('https://a.example.com/'), new URL('https://b.example.com/'))).toBe(true);
    expect(isSameSite(new URL('https://a.shop.co.uk/'), new URL('https://b.shop.co.uk/'))).toBe(true);
    expect(isSameSite(new URL('https://a.co.uk/'), new URL('https://b.co.uk/'))).toBe(false);
    expect(isSameSite(new URL('https://a.github.io/'), new URL('https://b.github.io/'))).toBe(false);
    expect(isSameSite(new URL('https://a.example.com/'), new URL('http://a.example.com/'))).toBe(false);
    expect(isSameSite(new URL('http://localhost:3000/'), new URL('http://localhost:4000/'))).toBe(true);
  });
});
