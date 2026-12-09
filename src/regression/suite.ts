import { hasRecording } from '../testcase/recording';
import type { TestCase } from '../testcase/types';
import type { ResultStatus, RunSummary, Suite, SuiteItem } from './types';

export const DEFAULT_SUITE_ID = 'default-suite';
export const DEFAULT_SUITE_NAME = 'Regression suite';

export function newSuite(now = Date.now()): Suite {
  return { id: DEFAULT_SUITE_ID, name: DEFAULT_SUITE_NAME, baseUrl: '', items: [], createdAt: now };
}

/** A test case can join a suite only when a person authorized it and its recording was kept. */
export function isRunnable(tc: TestCase): boolean {
  return tc.status === 'approved' && hasRecording(tc);
}

/**
 * Keep a suite in step with the test cases: authorized ones are added (at the end), ones that were
 * deleted or are no longer authorized are dropped, and the order and enabled flags of the rest are kept.
 */
export function syncSuiteItems(suite: Suite, testCases: readonly TestCase[]): Suite {
  const valid = new Set(testCases.filter(isRunnable).map((t) => t.id));
  const kept = suite.items.filter((i) => valid.has(i.testCaseId));
  const have = new Set(kept.map((i) => i.testCaseId));
  const added: SuiteItem[] = testCases
    .filter((t) => valid.has(t.id) && !have.has(t.id))
    .sort((a, b) => (a.decidedAt ?? a.generatedAt) - (b.decidedAt ?? b.generatedAt))
    .map((t) => ({ testCaseId: t.id, order: 0, mode: 'isolated' as const, enabled: true }));
  const items = [...kept, ...added].map((item, order) => ({ ...item, order }));
  const same =
    items.length === suite.items.length &&
    items.every((it, i) => suite.items[i]?.testCaseId === it.testCaseId && suite.items[i]?.order === it.order);
  return same ? suite : { ...suite, items };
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
