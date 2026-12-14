import { isBlockStep } from '../blocks/model';
import { hasRecording } from '../testcase/recording';
import type { TestCase } from '../testcase/types';
import type { ResultStatus, RunSummary, Suite, SuiteItem } from './types';
import { resolveApprovedTestCase } from '../testcase/published';

export const DEFAULT_SUITE_ID = 'default-suite';
export const DEFAULT_SUITE_NAME = 'Regression suite';

export function newSuite(now = Date.now(), name = DEFAULT_SUITE_NAME, id = DEFAULT_SUITE_ID): Suite {
  return { id, name, baseUrl: '', items: [], createdAt: now };
}

/** A new, empty automation suite. The id is short and safe to use in a file name and in the companion. */
export function createSuite(name: string, now = Date.now(), randomId: () => string = () => Math.random().toString(36).slice(2, 10)): Suite {
  return newSuite(now, cleanSuiteName(name) || 'Untitled suite', `suite-${randomId()}`);
}

/** A suite name as stored: trimmed, one line, at most 60 characters. */
export function cleanSuiteName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** A test case can join a suite only when a person authorized it and its recording was kept. */
export function isRunnable(tc: TestCase): boolean {
  // A case with a newer draft in progress still runs its approved revision.
  const approved = resolveApprovedTestCase(tc);
  // A case put together only from blocks has no recording of its own: the blocks bring it (see expandBlocks).
  return !!approved && (hasRecording(approved) || approved.steps.some(isBlockStep));
}

/**
 * Keep a suite in step with the test cases: ones that were deleted or are no longer authorized (or lost
 * their recording) are dropped, and the order and flags of the rest are kept. Nothing is added here:
 * a person chooses which authorized test cases belong to a suite.
 */
export function syncSuiteItems(suite: Suite, testCases: readonly TestCase[]): Suite {
  const valid = new Set(testCases.filter(isRunnable).map((t) => t.id));
  const kept = suite.items.filter((i) => valid.has(i.testCaseId));
  if (kept.length === suite.items.length) return suite;
  return { ...suite, items: kept.map((item, order) => ({ ...item, order })) };
}

/** Add test cases at the end of a suite. Ones already in it are left where they are. */
export function addItems(suite: Suite, testCaseIds: readonly string[]): Suite {
  const have = new Set(suite.items.map((i) => i.testCaseId));
  const fresh = [...new Set(testCaseIds)].filter((id) => !have.has(id));
  if (fresh.length === 0) return suite;
  const items = [...suite.items, ...fresh.map((testCaseId) => ({ testCaseId, order: 0, mode: 'isolated' as const, enabled: true }))];
  return { ...suite, items: items.map((item, order) => ({ ...item, order })) };
}

export function removeItem(suite: Suite, testCaseId: string): Suite {
  if (!suite.items.some((i) => i.testCaseId === testCaseId)) return suite;
  return { ...suite, items: suite.items.filter((i) => i.testCaseId !== testCaseId).map((item, order) => ({ ...item, order })) };
}

export function enabledItems(suite: Suite): SuiteItem[] {
  return suite.items.filter((i) => i.enabled).sort((a, b) => a.order - b.order);
}

export function moveItem(suite: Suite, testCaseId: string, delta: -1 | 1): Suite {
  const items = [...suite.items].sort((a, b) => a.order - b.order);
  const from = items.findIndex((i) => i.testCaseId === testCaseId);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= items.length) return suite;
  const moved = items.splice(from, 1)[0];
  if (!moved) return suite;
  items.splice(to, 0, moved);
  return { ...suite, items: items.map((i, order) => ({ ...i, order })) };
}

export function patchItem(suite: Suite, testCaseId: string, patch: Partial<Pick<SuiteItem, 'enabled' | 'mode'>>): Suite {
  return { ...suite, items: suite.items.map((i) => (i.testCaseId === testCaseId ? { ...i, ...patch } : i)) };
}

/** Accepts an http(s) address only, normalised to its origin; empty is allowed (use the recorded address). */
export function normalizeBaseUrl(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const text = raw.trim();
  if (!text) return { ok: true, value: '' };
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: 'Use an http or https address.' };
    if (url.username || url.password) return { ok: false, error: 'Do not put a login in the address.' };
    return { ok: true, value: url.origin };
  } catch {
    return { ok: false, error: 'Enter a full address such as https://staging.example.com.' };
  }
}

export function summarize(results: readonly { status: ResultStatus }[]): RunSummary {
  const s: RunSummary = { total: results.length, passed: 0, failed: 0, flaky: 0, skipped: 0 };
  for (const r of results) s[r.status] += 1;
  return s;
}
