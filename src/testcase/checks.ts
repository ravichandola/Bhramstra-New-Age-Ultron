import { kindNeedsValue } from '../shared/checkpointKinds';
import { validatePdfSpec } from '../pdf/validate';
import { validateTableSpec } from '../tables/validate';
import type { CheckpointKind } from '../types/session';
import type { TestCaseStep } from './types';

/**
 * The step has a check a run can evaluate: a kind that needs no value, a value for one that does, or a table
 * check that passes validation. A table or PDF check never reads `assertValue`: that is only its summary.
 */
export function isAutomatedCheck(step: Pick<TestCaseStep, 'assertion' | 'assertValue' | 'table' | 'pdf'>): boolean {
  if (!step.assertion) return false;
  if (step.assertion === 'table') return validateTableSpec(step.table).length === 0;
  if (step.assertion === 'pdf') return validatePdfSpec(step.pdf).length === 0;
  return !kindNeedsValue(step.assertion) || !!step.assertValue.trim();
}

/**
 * Changes a step's check kind. The table and PDF details only belong to their own kinds, so any other kind drops
 * them, and with them the summary that was kept as the step's value (otherwise "In the row where..." would become
 * the text a new kind checks).
 */
export function withAssertion<T extends Pick<TestCaseStep, 'assertion' | 'table' | 'pdf'> & { assertValue?: string }>(step: T, kind: CheckpointKind | null): T {
  const { table: _table, pdf: _pdf, ...rest } = step;
  const keep = (kind === 'table' && step.table ? { table: step.table } : {}) as Partial<T>;
  Object.assign(keep, kind === 'pdf' && step.pdf ? { pdf: step.pdf } : {});
  if (Object.keys(keep).length > 0) return { ...rest, assertion: kind, ...keep } as T;
  const leaving = (step.assertion === 'table' && !!step.table) || (step.assertion === 'pdf' && !!step.pdf);
  return { ...rest, ...(leaving && 'assertValue' in step ? { assertValue: '' } : {}), assertion: kind } as T;
}
