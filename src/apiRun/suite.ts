/** Building a suite from an import, and changing it. Pure. */
import { fingerprint } from '../apiImport/hash';
import type { ApiInventory } from '../apiImport/types';
import { detectAuth } from './auth/detect';
import type { ApiSuite, ApiSuiteItem } from './types';

export const suiteId = (sourceKey: string): string => `apisuite-${fingerprint(sourceKey)}`;

/** A server address from the file that can be used as it stands. */
const usableServer = (servers: readonly string[]): string => servers.find((s) => /^https?:\/\/[^{}]+$/i.test(s)) ?? '';

/**
 * The suite for this source with the new cases added. What the tester set up or changed is kept, and a case
 * already in the suite keeps its checks.
 */
export function upsertSuite(existing: ApiSuite | undefined, inventory: ApiInventory, items: readonly ApiSuiteItem[], now: number): ApiSuite {
  const base: ApiSuite = existing ?? {
    id: suiteId(inventory.sourceKey),
    name: inventory.title,
    sourceKey: inventory.sourceKey,
    baseUrl: usableServer(inventory.servers),
    auth: detectAuth(inventory),
    variables: {},
    authSchemes: inventory.authSchemes,
    items: [],
    createdAt: now,
  };
  const known = new Set(base.items.map((i) => i.id));
  return { ...base, items: [...base.items, ...items.filter((i) => !known.has(i.id))] };
}

/** "This is what I expect": the status the server gave becomes the check. */
export const acceptStatus = (suite: ApiSuite, itemId: string, status: number): ApiSuite => ({
  ...suite,
  items: suite.items.map((i) => (i.id === itemId ? { ...i, expect: { ...i.expect, status: String(status) } } : i)),
});
