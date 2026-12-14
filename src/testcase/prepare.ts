import type { TestCase } from './types';

/**
 * One stage that turns a stored test case into what is actually replayed, such as resolving shared elements,
 * inlining reusable blocks or running once per data row. Pure: no storage, no network, input not mutated.
 * A stage may return several test cases (one per data row); each needs its own `id` and `title`.
 */
export type TestCaseTransform = (tc: TestCase) => TestCase | readonly TestCase[];

/**
 * Turns stored test cases into runnable ones. The run request and the CI export take one of these instead of
 * knowing about elements, blocks or data sets, so a new stage never changes them.
 */
export type TestCasePreparer = (testCases: readonly TestCase[]) => TestCase[];

/** The preparer that runs every test case as stored. */
export const asStored: TestCasePreparer = (testCases) => [...testCases];

/** Chains stages in order: each one sees every test case the previous stage produced. */
export function pipeline(...stages: readonly TestCaseTransform[]): TestCasePreparer {
  return (testCases) =>
    stages.reduce<TestCase[]>((cases, stage) => cases.flatMap((tc) => {
      const out = stage(tc);
      return Array.isArray(out) ? [...out] : [out as TestCase];
    }), [...testCases]);
}
