import { kindNeedsValue } from '../shared/checkpointKinds';
import { validateTableSpec } from '../tables/validate';
import type { CheckpointKind } from '../types/session';
import type { TestCaseStep } from './types';

/**
 * The step has a check a run can evaluate: a kind that needs no value, a value for one that does, or a table
 * check that passes validation. A table check never reads `assertValue`: that is only its summary.
 */
export function isAutomatedCheck(step: Pick<TestCaseStep, 'assertion' | 'assertValue' | 'table'>): boolean {
  if (!step.assertion) return false;
  if (step.assertion === 'table') return validateTableSpec(step.table).length === 0;
  return !kindNeedsValue(step.assertion) || !!step.assertValue.trim();
}

/** Changes a step's check kind. The table details only belong to the `table` kind, so any other kind drops them. */
export function withAssertion<T extends Pick<TestCaseStep, 'assertion' | 'table'>>(step: T, kind: CheckpointKind | null): T {
  const { table: _dropped, ...rest } = step;
  return kind === 'table' && step.table ? { ...rest, assertion: kind, table: step.table } as T : { ...rest, assertion: kind } as T;
}
