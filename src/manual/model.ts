import { hasApprovedRevision, resolveApprovedTestCase } from '../testcase/published';
import type { TestCase } from '../testcase/types';
import type { ManualCaseResult, ManualRun, ManualRunSummary, ManualStatus, ManualSuite } from './types';

/** Most runs kept per suite, newest first. */
export const MAX_MANUAL_RUNS_PER_SUITE = 20;
const MAX_NOTE_CHARS = 1000;

const randomId = () => Math.random().toString(36).slice(2, 10);

export const cleanName = (raw: string): string => raw.replace(/\s+/g, ' ').trim().slice(0, 60);

/** A manual suite can hold any authorized test case: it needs no recording. */
export const isManualEligible = (tc: TestCase): boolean => hasApprovedRevision(tc);

export function createManualSuite(name: string, now = Date.now(), id: () => string = randomId): ManualSuite {
  return { id: `manual-${id()}`, name: cleanName(name) || 'Untitled suite', testCaseIds: [], createdAt: now };
}

export function addCases(suite: ManualSuite, ids: readonly string[]): ManualSuite {
  const fresh = [...new Set(ids)].filter((id) => !suite.testCaseIds.includes(id));
  return fresh.length === 0 ? suite : { ...suite, testCaseIds: [...suite.testCaseIds, ...fresh] };
}

export function removeCase(suite: ManualSuite, id: string): ManualSuite {
  return suite.testCaseIds.includes(id) ? { ...suite, testCaseIds: suite.testCaseIds.filter((x) => x !== id) } : suite;
}

export function moveCase(suite: ManualSuite, id: string, delta: -1 | 1): ManualSuite {
  const from = suite.testCaseIds.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= suite.testCaseIds.length) return suite;
  const ids = [...suite.testCaseIds];
  const [moved] = ids.splice(from, 1);
  ids.splice(to, 0, moved!);
  return { ...suite, testCaseIds: ids };
}

/** Drop ids of test cases that were deleted or are no longer authorized. */
export function pruneManualSuite(suite: ManualSuite, testCases: readonly TestCase[]): ManualSuite {
  const valid = new Set(testCases.filter(isManualEligible).map((t) => t.id));
  const kept = suite.testCaseIds.filter((id) => valid.has(id));
  return kept.length === suite.testCaseIds.length ? suite : { ...suite, testCaseIds: kept };
}

/** Start a run: every test case of the suite, in order, still to do. */
export function startRun(suite: ManualSuite, testCases: readonly TestCase[], tester: string, now = Date.now(), id: () => string = randomId): ManualRun {
  const byId = new Map(testCases.map((t) => [t.id, t]));
  const results: ManualCaseResult[] = suite.testCaseIds.flatMap((testCaseId) => {
    const tc = byId.get(testCaseId);
    return tc ? [{ testCaseId, title: resolveApprovedTestCase(tc)?.title ?? tc.title, status: 'pending' as const }] : [];
  });
  return { id: `mrun-${id()}`, suiteId: suite.id, suiteName: suite.name, tester: tester.replace(/\s+/g, ' ').trim().slice(0, 80), startedAt: now, results };
}

export function setResult(run: ManualRun, testCaseId: string, status: ManualStatus, note?: string): ManualRun {
  return {
    ...run,
    results: run.results.map((r) => {
      if (r.testCaseId !== testCaseId) return r;
      const text = (note ?? r.note ?? '').slice(0, MAX_NOTE_CHARS);
      const { note: _drop, ...rest } = r;
      return { ...rest, status, ...(text ? { note: text } : {}) };
    }),
  };
}

export function setNote(run: ManualRun, testCaseId: string, note: string): ManualRun {
  return { ...run, results: run.results.map((r) => (r.testCaseId === testCaseId ? { ...r, note: note.slice(0, MAX_NOTE_CHARS) } : r)) };
}

export function summarizeRun(run: Pick<ManualRun, 'results'>): ManualRunSummary {
  const s: ManualRunSummary = { total: run.results.length, passed: 0, failed: 0, blocked: 0, skipped: 0, pending: 0 };
  for (const r of run.results) s[r.status] += 1;
  return s;
}

export const isFinished = (run: ManualRun): boolean => run.finishedAt !== undefined;

/** The overall verdict of a finished run: any failure fails it; blocked or skipped tests make it incomplete. */
export function verdict(run: Pick<ManualRun, 'results'>): 'failed' | 'incomplete' | 'passed' | 'empty' {
  const s = summarizeRun(run);
  if (s.total === 0) return 'empty';
  if (s.failed > 0) return 'failed';
  if (s.blocked > 0 || s.skipped > 0 || s.pending > 0) return 'incomplete';
  return 'passed';
}

export function finishRun(run: ManualRun, now = Date.now()): ManualRun {
  return { ...run, finishedAt: now };
}
