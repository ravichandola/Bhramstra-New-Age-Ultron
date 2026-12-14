/** Building a suite from an import, and changing it. Pure. */
import { fingerprint } from '../apiImport/hash';
import type { ApiInventory } from '../apiImport/types';
import { detectAuth } from './auth/detect';
import type { ApiSuite, ApiSuiteItem, FieldRule } from './types';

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

/** Baselines learned by a run are kept with their cases. */
export function withLearned(suite: ApiSuite, results: readonly { itemId: string; learned?: FieldRule[] }[]): ApiSuite {
  const learned = new Map(results.flatMap((r) => (r.learned ? [[r.itemId, r.learned] as const] : [])));
  return learned.size ? { ...suite, items: suite.items.map((i) => (learned.has(i.id) ? { ...i, expect: { ...i.expect, rules: learned.get(i.id)! } } : i)) } : suite;
}

/**
 * The tester fixed the request of an operation: every case of it keeps what it varies, on top of the new body.
 */
export function rebaseBodies(suite: ApiSuite, operationKey: string, next: unknown): ApiSuite {
  const main = suite.items.find((i) => i.operationKey === operationKey && i.kind === 'happy');
  if (!main) return suite;
  return { ...suite, items: suite.items.map((i) => (i.operationKey === operationKey && i.body !== undefined ? { ...i, body: rebase(main.body, i.body, next) } : i)) };
}

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function rebase(base: unknown, variant: unknown, next: unknown): unknown {
  if (equal(base, variant)) return next;
  if (Array.isArray(base) && Array.isArray(variant) && Array.isArray(next) && variant.length === base.length) return variant.map((v, i) => rebase(base[i], v, next[i] ?? next[0]));
  if (!isPlain(base) || !isPlain(variant) || !isPlain(next)) return variant;
  const out: Record<string, unknown> = { ...next };
  for (const key of new Set([...Object.keys(base), ...Object.keys(variant)])) {
    if (!Object.hasOwn(variant, key)) delete out[key];
    else if (!equal(base[key], variant[key])) out[key] = Object.hasOwn(base, key) && Object.hasOwn(next, key) ? rebase(base[key], variant[key], next[key]) : variant[key];
  }
  return out;
}

/** "This is what I expect": the status the server gave becomes the check. */
export const acceptStatus = (suite: ApiSuite, itemId: string, status: number): ApiSuite => ({
  ...suite,
  items: suite.items.map((i) => (i.id === itemId ? { ...i, expect: { ...i.expect, status: String(status) } } : i)),
});
