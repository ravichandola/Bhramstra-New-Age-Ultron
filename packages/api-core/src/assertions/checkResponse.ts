import { createRedactor } from '../responseRedaction.ts';
import { createDefaultAssertionRegistry } from './builtins.ts';
import { extractValues, looksLikeCredentialSource, type ExtractionResult } from './extraction.ts';
import type { AssertionRegistry, AssertionResponse } from './registry.ts';
import { evaluateAssertions, type AssertionResult, type AssertionSummary } from './summary.ts';

const MASK = '[redacted]';

export interface CheckResponseInput {
  assertions?: readonly unknown[];
  extractions?: readonly unknown[];
  response: AssertionResponse;
  registry?: AssertionRegistry;
  /** Fills `{{name}}` in the text a check compares with. A name it does not know makes that check "not checked". */
  resolve?: (name: string) => string | undefined;
}

export interface CheckReport {
  results: AssertionResult[];
  summary: AssertionSummary;
  /** Secret extraction results carry no value: it is only in `variables`. */
  extractions: ExtractionResult[];
  /** What was extracted, for later requests. The caller keeps these in memory only. */
  variables: Record<string, string>;
  /** Extracted values that are credentials. The caller masks them wherever it shows data. */
  secretValues: string[];
}

class Missing extends Error {}

function fill(text: string, resolve: (name: string) => string | undefined): string {
  return text.replace(/\{\{([^{}]+)\}\}/g, (_token, raw: string) => {
    const value = resolve(raw.trim());
    if (value === undefined) throw new Missing(raw.trim());
    return value;
  });
}

/** Fills references in the strings a check compares with. Other parts of a check are left as they are. */
function withVariables(spec: unknown, resolve: (name: string) => string | undefined): unknown {
  if (typeof spec !== 'object' || spec === null) return spec;
  const copy = { ...(spec as Record<string, unknown>) };
  for (const key of ['value', 'text'] as const) {
    if (typeof copy[key] === 'string') copy[key] = fill(copy[key] as string, resolve);
  }
  return copy;
}

function hidesActual(spec: unknown): boolean {
  if (typeof spec !== 'object' || spec === null) return false;
  const { type, name, path } = spec as { type?: unknown; name?: unknown; path?: unknown };
  if (type === 'header' && typeof name === 'string') return looksLikeCredentialSource(name);
  if (type === 'jsonPath' && typeof path === 'string') return looksLikeCredentialSource(path);
  return false;
}

/**
 * Runs the extractions and checks of a request against one response and returns a report that is safe to show.
 * Order matters: values are extracted first, so a token a check could echo is masked before any text is built.
 * Nothing should call `evaluateAssertions` directly for output: its `actual` holds raw values.
 */
export function checkResponse(input: CheckResponseInput): CheckReport {
  const { response, resolve } = input;
  const registry = input.registry ?? createDefaultAssertionRegistry();
  const extracted = extractValues(input.extractions ?? [], response);
  const secretValues = extracted.results.filter((r) => r.secret && r.value !== undefined).map((r) => r.value as string);

  const redactor = createRedactor();
  for (const value of secretValues) redactor.addSecret(value);
  redactor.addResponseHeaders(response.headers);

  const specs = input.assertions ?? [];
  const unresolved = new Map<number, string>();
  const prepared = specs.map((spec, index) => {
    if (!resolve) return spec;
    try {
      return withVariables(spec, resolve);
    } catch (error) {
      if (!(error instanceof Missing)) throw error;
      unresolved.set(index, error.message);
      return { type: '__unresolved__' };
    }
  });
  const evaluated = evaluateAssertions(prepared, response, registry);

  const results = evaluated.results.map((result): AssertionResult => {
    const original = specs[result.index];
    const missing = unresolved.get(result.index);
    if (missing !== undefined) {
      return { index: result.index, spec: original as AssertionResult['spec'], verdict: 'not_checked', reason: `The variable ${missing} is not set.` };
    }
    const safe: AssertionResult = { ...result, spec: original as AssertionResult['spec'] };
    if (result.actual !== undefined) safe.actual = hidesActual(original) ? MASK : redactor.text(result.actual);
    if (result.reason !== undefined) safe.reason = redactor.text(result.reason);
    return safe;
  });

  const count = (verdict: string) => results.filter((r) => r.verdict === verdict).length;
  const failed = count('failed');
  const notChecked = count('not_checked');
  const summary: AssertionSummary = {
    passed: count('passed'), failed, notChecked, total: results.length,
    verdict: failed > 0 ? 'failed' : notChecked > 0 ? 'needs_attention' : 'passed',
  };
  return {
    results,
    summary,
    extractions: extracted.results.map((r) => {
      if (!r.secret) return r;
      const { value: _hidden, ...rest } = r;
      return rest;
    }),
    variables: extracted.variables,
    secretValues,
  };
}
