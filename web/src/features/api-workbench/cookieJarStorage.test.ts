import { beforeEach, describe, expect, it } from 'vitest';
import type { StoredCookie } from '@bhramastra/api-core';
import { cookieJarStorageKey, loadSessionCookies, saveSessionCookies } from './cookieJarStorage';

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const cookie = (over: Partial<StoredCookie> = {}): StoredCookie => ({
  name: 'sid',
  value: 'safe-value',
  domain: 'api.test',
  hostOnly: true,
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'Lax',
  expiresAt: NOW + 60_000,
  createdAt: NOW,
  ...over,
});

describe('cookieJarStorage', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('scopes cookies by userId, workspaceId, and profileId without collisions and hides them when userId is absent', () => {
    saveSessionCookies('user-a', 'ws-1', 'dev', [cookie()]);
    saveSessionCookies('user-a', 'ws-1', null, [cookie({ name: 'null-profile' })]);
    saveSessionCookies('user-a', 'ws-1', 'default', [cookie({ name: 'named-default' })]);
    expect(loadSessionCookies('user-a', 'ws-1', 'dev', NOW)).toHaveLength(1);
    expect(loadSessionCookies('user-a', 'ws-1', null, NOW).map((c) => c.name)).toEqual(['null-profile']);
    expect(loadSessionCookies('user-a', 'ws-1', 'default', NOW).map((c) => c.name)).toEqual(['named-default']);
    expect(loadSessionCookies('user-a:ws-1', 'dev', null, NOW)).toEqual([]);
    expect(loadSessionCookies('user-b', 'ws-1', 'dev', NOW)).toEqual([]);
    expect(loadSessionCookies('user-a', 'ws-2', 'dev', NOW)).toEqual([]);
    expect(loadSessionCookies('user-a', 'ws-1', 'staging', NOW)).toEqual([]);
    expect(loadSessionCookies(undefined, 'ws-1', 'dev', NOW)).toEqual([]);
  });

  it('drops expired, unsafe, and invalid prefix/SameSite entries', () => {
    window.sessionStorage.setItem(
      cookieJarStorageKey('user-a', 'ws-1', 'dev'),
      JSON.stringify([
        cookie({ name: 'good' }),
        cookie({ name: 'expired', expiresAt: NOW - 1 }),
        cookie({ name: 'smuggled', value: '1; admin=true\r\nX-Evil: 1' }),
        cookie({ name: 'empty-domain', domain: '' }),
        cookie({ name: 'bad-path', path: 'relative' }),
        cookie({ name: 'insecure-none', sameSite: 'None', secure: false }),
        cookie({ name: '__Secure-bad', secure: false }),
        cookie({ name: '__Host-bad', hostOnly: false }),
      ]),
    );
    expect(loadSessionCookies('user-a', 'ws-1', 'dev', NOW).map((c) => c.name)).toEqual(['good']);
  });
});
