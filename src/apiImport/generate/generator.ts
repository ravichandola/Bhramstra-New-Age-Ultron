import type { ApiOperation } from '../types';
import { buildBaseRequest } from './request';
import { DEFAULT_RULES } from './rules';
import type { ApiScenario, ScenarioRule } from './types';

export const MAX_SCENARIOS_PER_OPERATION = 400;

/** Runs the rules over one operation. Same input, same output: no clock, randomness or network. */
export function generateScenarios(operation: ApiOperation, rules: readonly ScenarioRule[] = DEFAULT_RULES): ApiScenario[] {
  const { base, gaps } = buildBaseRequest(operation);
  return rules.flatMap((rule) => rule.generate({ operation, base, baseGaps: gaps })).slice(0, MAX_SCENARIOS_PER_OPERATION);
}
