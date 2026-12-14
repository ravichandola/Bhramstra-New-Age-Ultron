import type { TestCase } from './types';

/** True when this test case has an approved version that suites can run (even if a newer draft is in progress). */
export function hasApprovedRevision(tc: Pick<TestCase, 'status' | 'publishedSnapshot'>): boolean {
  return tc.status === 'approved' || Boolean(tc.publishedSnapshot);
}

/**
 * Resolves the runnable approved revision of a test case.
 * - If the case is currently `approved` (including legacy cases without `publishedSnapshot`), returns it as-is.
 * - If a replacement revision is in `draft` or `submitted` and `publishedSnapshot` exists, returns a `TestCase`
 *   representing the last approved snapshot so suites and CI continue to run the approved version.
 * - Returns `null` if the test case has never been approved.
 */
export function resolveApprovedTestCase(tc: TestCase): TestCase | null {
  if (tc.status === 'approved') {
    return tc;
  }
  const snap = tc.publishedSnapshot;
  if (!snap) return null;
  return {
    ...tc,
    status: 'approved',
    title: snap.title,
    objective: snap.objective ?? tc.objective,
    preconditions: snap.preconditions ?? tc.preconditions,
    steps: snap.steps,
    dataSets: snap.dataSets ?? tc.dataSets,
    recording: snap.recording ?? tc.recording,
    recordingPath: snap.recordingPath ?? tc.recordingPath,
    revision: snap.revision,
  };
}
