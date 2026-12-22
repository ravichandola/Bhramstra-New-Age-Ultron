import { parseHttpUrl, SECRET_NAME_PATTERN } from '@bhramastra/api-contracts';
import type { SecretResolver } from '@bhramastra/api-core';

/**
 * Secret values for API Workbench, kept in the extension on this computer.
 *
 * A value is kept per account, workspace, destination origin and name, and is only ever given to a request to that
 * origin. Content scripts cannot read it (background.ts makes `chrome.storage.local` trusted-only). Nothing here logs,
 * returns or posts a value except `resolve` for the runner, and `listSecrets` never carries one.
 */
export const SECRETS_KEY = 'bhramastra:workbench:secrets';
export const MAX_SECRETS = 500;
export const MAX_SECRET_CHARS = 8 * 1024;

export interface StoredSecret {
  userId: string;
  workspaceId: string;
  /** A canonical HTTP(S) origin. */
  origin: string;
  name: string;
  value: string;
  updatedAt: number;
}

export interface SecretStore {
  v: 1;
  items: StoredSecret[];
}

/** Where a secret may be used: one account, one workspace, one destination. */
export interface SecretScope {
  userId: string;
  workspaceId: string;
  origin: string;
}

/** What the secrets list may show. There is no `value` here on purpose. */
export type SecretListing = Omit<StoredSecret, 'value'>;

const EMPTY: SecretStore = { v: 1, items: [] };

const sameKey = (item: StoredSecret, scope: SecretScope, name: string) =>
  item.userId === scope.userId && item.workspaceId === scope.workspaceId && item.origin === scope.origin && item.name === name;

/** Reads what storage holds. Anything malformed counts as empty (or is skipped), so the person is asked again. */
export function parseSecrets(value: unknown): SecretStore {
  if (typeof value !== 'object' || value === null || (value as { v?: unknown }).v !== 1) return EMPTY;
  const raw = (value as { items?: unknown }).items;
  if (!Array.isArray(raw)) return EMPTY;
  const items: StoredSecret[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { userId, workspaceId, origin, name, value: secret, updatedAt } = item as Record<string, unknown>;
    if (typeof userId !== 'string' || !userId || typeof workspaceId !== 'string' || !workspaceId) continue;
    if (typeof origin !== 'string' || parseHttpUrl(origin)?.origin !== origin) continue;
    if (typeof name !== 'string' || !SECRET_NAME_PATTERN.test(name)) continue;
    if (typeof secret !== 'string' || secret.length < 1 || secret.length > MAX_SECRET_CHARS) continue;
    if (typeof updatedAt !== 'number') continue;
    items.push({ userId, workspaceId, origin, name, value: secret, updatedAt });
  }
  return { v: 1, items: items.slice(-MAX_SECRETS) };
}

/** Adds a secret, or replaces the one with the same key. The oldest items go first when the list is full. */
export function withSecret(store: SecretStore, scope: SecretScope, name: string, value: string, now: number): SecretStore {
  if (parseHttpUrl(scope.origin)?.origin !== scope.origin) throw new TypeError('Expected a canonical HTTP(S) origin.');
  if (!SECRET_NAME_PATTERN.test(name)) throw new TypeError('Not a secret name.');
  if (value.length < 1 || value.length > MAX_SECRET_CHARS) throw new RangeError('A secret is 1 to 8192 characters.');
  const kept = store.items.filter((item) => !sameKey(item, scope, name));
  return { v: 1, items: [...kept, { ...scope, name, value, updatedAt: now }].slice(-MAX_SECRETS) };
}

export function withoutSecret(store: SecretStore, scope: SecretScope, name: string): SecretStore {
  return { v: 1, items: store.items.filter((item) => !sameKey(item, scope, name)) };
}

/** The names set for this account, workspace and origin. */
export function setNames(store: SecretStore, scope: SecretScope, names: readonly string[]): string[] {
  return names.filter((name) => store.items.some((item) => sameKey(item, scope, name)));
}

/** A value for exactly this scope and name, or undefined. */
export function secretValue(store: SecretStore, scope: SecretScope, name: string): string | undefined {
  return store.items.find((item) => sameKey(item, scope, name))?.value;
}

/** Everything this account has set, newest first, without values. */
export function listSecrets(store: SecretStore, userId: string): SecretListing[] {
  return store.items
    .filter((item) => item.userId === userId)
    .map(({ userId: u, workspaceId, origin, name, updatedAt }) => ({ userId: u, workspaceId, origin, name, updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Storage adapter. Writes go one at a time, so two quick saves cannot overwrite each other. */
export function createSecretStorage(area: Pick<chrome.storage.StorageArea, 'get' | 'set'> = chrome.storage.local) {
  let writes: Promise<unknown> = Promise.resolve();

  async function read(): Promise<SecretStore> {
    return parseSecrets((await area.get(SECRETS_KEY))[SECRETS_KEY]);
  }

  function update(change: (store: SecretStore) => SecretStore): Promise<SecretStore> {
    const run = writes.then(async () => {
      const next = change(await read());
      await area.set({ [SECRETS_KEY]: next });
      return next;
    });
    writes = run.catch(() => {});
    return run;
  }

  return {
    storageKind: 'chrome_local_unencrypted' as const,
    read,
    /** Resolves without the value, so a caller cannot echo it by accident. */
    async save(scope: SecretScope, name: string, value: string, now = Date.now()): Promise<void> {
      await update((s) => withSecret(s, scope, name, value, now));
    },
    async remove(scope: SecretScope, name: string): Promise<void> {
      await update((s) => withoutSecret(s, scope, name));
    },
  };
}

/**
 * Ephemeral in-memory device secret store (SEC-04 compliant alternative to persistent Chrome local storage).
 * Values are never persisted to disk, localStorage, or chrome.storage.local, and are wiped on `clear()`.
 */
export function createEphemeralSecretStorage() {
  let store: SecretStore = EMPTY;
  return {
    storageKind: 'ephemeral_memory' as const,
    async read(): Promise<SecretStore> {
      return { v: 1, items: [...store.items] };
    },
    async save(scope: SecretScope, name: string, value: string, now = Date.now()): Promise<void> {
      store = withSecret(store, scope, name, value, now);
    },
    async remove(scope: SecretScope, name: string): Promise<void> {
      store = withoutSecret(store, scope, name);
    },
    clear(): void {
      store = EMPTY;
    },
  };
}

export type SecretStorage = Pick<ReturnType<typeof createSecretStorage>, 'read' | 'save' | 'remove'>;

/**
 * Hands the runner the secrets of one execution. It reads storage when asked, so a restarted worker finds them, and it
 * answers only for this account, workspace and destination: the same name set for another address is not found.
 */
export function createSecretResolver(storage: Pick<SecretStorage, 'read'>, scope: SecretScope): SecretResolver {
  return {
    async resolve(ref) {
      return secretValue(await storage.read(), scope, ref.secret);
    },
  };
}
