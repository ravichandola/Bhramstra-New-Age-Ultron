import type { ActionItem } from '../types/session';
import type { StepCoverage } from './types';

/**
 * How much of a replayed journey is actually checked. A step counts as asserted when a checkpoint
 * (a real assertion) follows it before the next step; a step that only ran counts as not asserted.
 * Checkpoint steps are the assertions themselves, so they are not counted as steps.
 */
export function computeCoverage(actions: readonly Pick<ActionItem, 'kind'>[]): StepCoverage {
  let steps = 0;
  let asserted = 0;
  let current = false;
  for (const action of actions) {
    if (action.kind === 'checkpoint') {
      if (steps > 0 && !current) {
        current = true;
        asserted += 1;
      }
      continue;
    }
    steps += 1;
    current = false;
  }
  return { steps, asserted };
}

/** A test case with this few real checks is a smoke test at best; the panel warns before it is authorized. */
export function lowCoverage(coverage: StepCoverage): boolean {
  return coverage.steps > 0 && coverage.asserted / coverage.steps < 0.25;
}
