import type { AssertionSpec, AssertionVerdict } from '@bhramastra/api-contracts';
import { createDefaultAssertionRegistry } from './builtins.ts';
import { createAssertionContext, type AssertionOutcome, type AssertionRegistry, type AssertionResponse } from './registry.ts';

export { createDefaultAssertionRegistry } from './builtins.ts';
export { extractValues } from './extraction.ts';
export type { ExtractionResult } from './extraction.ts';
export { queryJsonPath, parseJsonPath } from './jsonPath.ts';
export { validateJsonSchema } from './jsonSchema.ts';
export type { SchemaOutcome } from './jsonSchema.ts';
export { createAssertionContext, createAssertionRegistry } from './registry.ts';
export type { AssertionContext, AssertionOutcome, AssertionRegistry, AssertionResponse, AssertionType, ParseResult } from './registry.ts';
export { safeRegex } from './safeRegex.ts';

export interface AssertionResult extends AssertionOutcome { index: number; spec: AssertionSpec | Record<string, unknown> }

export interface AssertionSummary {
  passed: number;
  failed: number;
  notChecked: number;
  /** How many checks ran. 0 means there were none: a caller can tell "no checks" from a pass. */
  total: number;
  /** `passed` only when every check passed. A check that could not run makes it `needs_attention`, never `passed`. */
  verdict: 'passed' | 'failed' | 'needs_attention';
}

export function evaluateAssertions(
  specs: readonly unknown[],
  response: AssertionResponse,
  registry: AssertionRegistry = createDefaultAssertionRegistry(),
): { results: AssertionResult[]; summary: AssertionSummary } {
  const context = createAssertionContext(response);
  const results = specs.map((spec, index) => ({ index, spec: spec as AssertionResult['spec'], ...registry.evaluate(spec, context) }));
  const count = (verdict: AssertionVerdict) => results.filter((result) => result.verdict === verdict).length;
  const failed = count('failed');
  const notChecked = count('not_checked');
  return {
    results,
    summary: { passed: count('passed'), failed, notChecked, total: results.length, verdict: failed > 0 ? 'failed' : notChecked > 0 ? 'needs_attention' : 'passed' },
  };
}
