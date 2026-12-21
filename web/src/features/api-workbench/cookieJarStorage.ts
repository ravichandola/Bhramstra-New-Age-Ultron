import { deleteCookie as removeCookieFromList, isSafeCookiePair, type StoredCookie } from '@bhramastra/api-core';
import { useCallback, useEffect, useState } from 'react';

const KEY_PREFIX = 'bhramastra:wb:cookies:';

/** Collision-free sessionStorage key scoped to user, workspace, and active profile (null distinct from `"default"`). */
export function cookieJarStorageKey(userId: string, workspaceId: string, profileId: string | null): string {
  return `${KEY_PREFIX}${JSON.stringify([userId, workspaceId, profileId])}`;
}

function isStoredCookie(value: unknown): value is StoredCookie {
  if (!value || typeof value !== 'object') return false;
  const c = value as Record<string, unknown>;
  if (
    typeof c.name !== 'string'
    || typeof c.value !== 'string'
    || !isSafeCookiePair(c.name, c.value)
    || typeof c.domain !== 'string'
    || c.domain.length === 0
    || typeof c.hostOnly !== 'boolean'
    || typeof c.path !== 'string'
    || !c.path.startsWith('/')
    || typeof c.secure !== 'boolean'
    || typeof c.httpOnly !== 'boolean'
    || (c.sameSite !== 'Strict' && c.sameSite !== 'Lax' && c.sameSite !== 'None')
    || (c.expiresAt !== null && (typeof c.expiresAt !== 'number' || !Number.isFinite(c.expiresAt)))
    || typeof c.createdAt !== 'number'
    || !Number.isFinite(c.createdAt)
  ) {
    return false;
  }
  if (c.sameSite === 'None' && !c.secure) return false;
  if (c.name.startsWith('__Secure-') && !c.secure) return false;
  if (c.name.startsWith('__Host-') && (!c.secure || !c.hostOnly || c.path !== '/')) return false;
  return true;
}

/** Reads non-expired cookies for a user + workspace + profile from sessionStorage (gone when the browser closes). */
export function loadSessionCookies(
  userId: string | undefined,
  workspaceId: string,
  profileId: string | null,
  now = Date.now(),
): StoredCookie[] {
  if (!userId) return [];
  try {
    const raw = window.sessionStorage.getItem(cookieJarStorageKey(userId, workspaceId, profileId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isStoredCookie).filter((c) => c.expiresAt === null || c.expiresAt > now);
  } catch {
    return [];
  }
}

export function saveSessionCookies(
  userId: string | undefined,
  workspaceId: string,
  profileId: string | null,
  cookies: readonly StoredCookie[],
): void {
  if (!userId) return;
  try {
    if (cookies.length === 0) window.sessionStorage.removeItem(cookieJarStorageKey(userId, workspaceId, profileId));
    else window.sessionStorage.setItem(cookieJarStorageKey(userId, workspaceId, profileId), JSON.stringify(cookies));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

/** Session-only cookie jar view per user, workspace, and active profile. Never written to Supabase. */
export function useCookieJar(userId: string | undefined, workspaceId: string, profileId: string | null) {
  const scopeKey = JSON.stringify([userId ?? null, workspaceId, profileId]);
  const [state, setState] = useState<{ scopeKey: string; cookies: StoredCookie[] }>(() => ({
    scopeKey,
    cookies: loadSessionCookies(userId, workspaceId, profileId),
  }));

  useEffect(() => {
    setState({ scopeKey, cookies: loadSessionCookies(userId, workspaceId, profileId) });
  }, [scopeKey, userId, workspaceId, profileId]);

  const cookies = state.scopeKey === scopeKey ? state.cookies : loadSessionCookies(userId, workspaceId, profileId);

  const deleteCookie = useCallback((target: Pick<StoredCookie, 'name' | 'domain' | 'path'>) => {
    if (!userId) return;
    setState((current) => {
      const base = current.scopeKey === scopeKey ? current.cookies : loadSessionCookies(userId, workspaceId, profileId);
      const next = removeCookieFromList(base, target);
      saveSessionCookies(userId, workspaceId, profileId, next);
      return { scopeKey, cookies: next };
    });
  }, [scopeKey, userId, workspaceId, profileId]);

  const clearAll = useCallback(() => {
    if (!userId) return;
    saveSessionCookies(userId, workspaceId, profileId, []);
    setState({ scopeKey, cookies: [] });
  }, [scopeKey, userId, workspaceId, profileId]);

  return { cookies, deleteCookie, clearAll };
}
