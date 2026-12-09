import { buildTestCasePlaywright, planTestCase } from '../testcase/export';
import { hasRecording } from '../testcase/recording';
import type { TestCase } from '../testcase/types';
import { computeCoverage } from './coverage';
import type { StepCoverage } from './types';

export interface RegressionSpec {
  /** Full Playwright spec source, built here from validated data only. */
  spec: string;
  coverage: StepCoverage;
}

/**
 * The spec a regression run executes for one authorized test case: the reviewed steps and assertions,
 * with the safety net, dialog handling and wait hints switched on. Pure: no storage, no network.
 * Returns null when the test case has no stored recording.
 */
export function buildRegressionSpec(tc: TestCase): RegressionSpec | null {
  if (!hasRecording(tc)) return null;
  const { session, actions, checkpoints } = tc.recording;
  const plan = planTestCase(tc, actions, checkpoints);
  return {
    spec: buildTestCasePlaywright(tc, session, actions, checkpoints, { regression: true, title: tc.title }),
    coverage: computeCoverage(plan.outActions),
  };
}
