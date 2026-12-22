import { OAUTH_TOKEN_LIMITS } from '@bhramastra/api-core';
import { parseHttpUrl, type OAuthGrant } from '@bhramastra/api-contracts';

/**
 * OAuth 2.0 tokens for API Workbench, kept in the extension on this computer.
 *
 * They live in `chrome.storage.session`: memory only, never written to the Chrome profile on disk, and gone when the
 * browser closes. A token file left on disk could be read by malware or another person on the same computer account.
 * The price is a new sign-in (authorization code) or a new token request (client credentials) after a browser restart.
 *
 * A token is kept per account, workspace, API origin and the settings it was obtained with, and is only ever attached
 * to a request to that origin. Content scripts cannot read it (`chrome.storage.session` is trusted-only by default).
 * Nothing here logs, returns or posts a token except `tokenFor` for the provider, and `listTokens` never carries one.
 */
export const OAUTH_TOKENS_KEY = 'bhramastra:workbench:oauth-tokens';
export const MAX_OAUTH_TOKENS = 200;

export interface StoredToken {
  userId: string;
  workspaceId: string;
  /** The canonical HTTP(S) origin of the API this token is for. */
  origin: string;
  /** `settingsKey` of the compiled OAuth settings: another grant, address, client or scope is another token. */
  settingsKey: string;
  /** The canonical origin of the token endpoint that issued it. */
  tokenOrigin: string;
  grant: OAuthGrant;
  accessToken: string;
  refreshToken?: string;
  /** Milliseconds since the epoch when it was asked for (taken before the request went out). */
  obtainedAt: number;
  /** When to stop using it (the expiry minus a margin), or null when the provider gave no lifetime. */
  usableUntil: number | null;
  scope?: string;
}

export interface TokenStore {
  v: 1;
  items: StoredToken[];
}

/** Where a token may be used. */
export interface TokenScope {
  userId: string;
  workspaceId: string;
  origin: string;
  settingsKey: string;
}

/** What the tokens list may show. There is no token here on purpose. */
export interface TokenListing {
  userId: string;
  workspaceId: string;
  origin: string;
  settingsKey: string;
  tokenOrigin: string;
  grant: OAuthGrant;
  obtainedAt: number;
  usableUntil: number | null;
  hasRefreshToken: boolean;
  scope?: string;
}

const EMPTY: TokenStore = { v: 1, items: [] };

const sameScope = (item: StoredToken, scope: TokenScope) =>
  item.userId === scope.userId && item.workspaceId === scope.workspaceId
  && item.origin === scope.origin && item.settingsKey === scope.settingsKey;

const isOrigin = (value: unknown): value is string => typeof value === 'string' && parseHttpUrl(value)?.origin === value;
const isToken = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= OAUTH_TOKEN_LIMITS.tokenChars;

/** Reads what storage holds. Anything malformed counts as empty (or is skipped), so the person signs in again. */
export function parseTokens(value: unknown): TokenStore {
  if (typeof value !== 'object' || value === null || (value as { v?: unknown }).v !== 1) return EMPTY;
  const raw = (value as { items?: unknown }).items;
  if (!Array.isArray(raw)) return EMPTY;
  const items: StoredToken[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.userId !== 'string' || !r.userId || typeof r.workspaceId !== 'string' || !r.workspaceId) continue;
    if (!isOrigin(r.origin) || !isOrigin(r.tokenOrigin)) continue;
    if (typeof r.settingsKey !== 'string' || !r.settingsKey) continue;
    if (r.grant !== 'client_credentials' && r.grant !== 'authorization_code' && r.grant !== 'password') continue;
    if (!isToken(r.accessToken)) continue;
    if (r.refreshToken !== undefined && !isToken(r.refreshToken)) continue;
    if (typeof r.obtainedAt !== 'number' || !Number.isFinite(r.obtainedAt)) continue;
    if (r.usableUntil !== null && (typeof r.usableUntil !== 'number' || !Number.isFinite(r.usableUntil))) continue;
    if (r.scope !== undefined && typeof r.scope !== 'string') continue;
    items.push({
      userId: r.userId, workspaceId: r.workspaceId, origin: r.origin, settingsKey: r.settingsKey, tokenOrigin: r.tokenOrigin,
      grant: r.grant, accessToken: r.accessToken, obtainedAt: r.obtainedAt, usableUntil: r.usableUntil as number | null,
      ...(r.refreshToken === undefined ? {} : { refreshToken: r.refreshToken as string }),
      ...(r.scope === undefined ? {} : { scope: r.scope }),
    });
  }
  return { v: 1, items: items.slice(-MAX_OAUTH_TOKENS) };
}

/** Adds a token, or replaces the one with the same scope. The oldest items go first when the list is full. */
export function withToken(store: TokenStore, token: StoredToken): TokenStore {
  if (!isOrigin(token.origin) || !isOrigin(token.tokenOrigin)) throw new TypeError('Expected a canonical HTTP(S) origin.');
  if (!isToken(token.accessToken) || (token.refreshToken !== undefined && !isToken(token.refreshToken))) {
    throw new RangeError('A token is 1 to 8192 characters.');
  }
  const kept = store.items.filter((item) => !sameScope(item, token));
  return { v: 1, items: [...kept, token].slice(-MAX_OAUTH_TOKENS) };
}

export function withoutToken(store: TokenStore, scope: TokenScope): TokenStore {
  return { v: 1, items: store.items.filter((item) => !sameScope(item, scope)) };
}

/** The token for exactly this account, workspace, API origin and settings, or undefined. */
export function tokenFor(store: TokenStore, scope: TokenScope): StoredToken | undefined {
  return store.items.find((item) => sameScope(item, scope));
}

/** Everything this account holds, newest first, without tokens. */
export function listTokens(store: TokenStore, userId: string): TokenListing[] {
  return store.items
    .filter((item) => item.userId === userId)
    .map((item) => ({
      userId: item.userId, workspaceId: item.workspaceId, origin: item.origin, settingsKey: item.settingsKey,
      tokenOrigin: item.tokenOrigin, grant: item.grant, obtainedAt: item.obtainedAt, usableUntil: item.usableUntil,
      hasRefreshToken: item.refreshToken !== undefined, ...(item.scope === undefined ? {} : { scope: item.scope }),
    }))
    .sort((a, b) => b.obtainedAt - a.obtainedAt);
}

/** Storage adapter. Writes go one at a time, so two quick saves cannot overwrite each other. */
export function createTokenStorage(area: Pick<chrome.storage.StorageArea, 'get' | 'set'> = chrome.storage.session) {
  let writes: Promise<unknown> = Promise.resolve();

  async function read(): Promise<TokenStore> {
    return parseTokens((await area.get(OAUTH_TOKENS_KEY))[OAUTH_TOKENS_KEY]);
  }

  function update(change: (store: TokenStore) => TokenStore): Promise<TokenStore> {
    const run = writes.then(async () => {
      const next = change(await read());
      await area.set({ [OAUTH_TOKENS_KEY]: next });
      return next;
    });
    writes = run.catch(() => {});
    return run;
  }

  return {
    read,
    /** Resolves without the token, so a caller cannot echo it by accident. */
    async save(token: StoredToken): Promise<void> {
      await update((s) => withToken(s, token));
    },
    async remove(scope: TokenScope): Promise<void> {
      await update((s) => withoutToken(s, scope));
    },
  };
}

export type TokenStorage = ReturnType<typeof createTokenStorage>;
