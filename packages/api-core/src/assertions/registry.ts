import type { AssertionVerdict } from '@bhramastra/api-contracts';

/** What an assertion or extraction can look at. Built by the runner from one execution result. */
export interface AssertionResponse {
  status: number;
  headers: ReadonlyArray<readonly [string, string]>;
  body: string;
  /** True when the body was cut at the runner's cap: anything about the body is then not checked. */
  truncated: boolean;
  /** Milliseconds measured by the runner, or null when it measured nothing. */
  elapsedMs: number | null;
}

export interface AssertionOutcome {
  verdict: AssertionVerdict;
  /** What was seen, short and already safe to show. */
  actual?: string;
  /** Why it failed or could not be checked. */
  reason?: string;
}

export interface AssertionContext {
  response: AssertionResponse;
  /** The body parsed as JSON once and shared by every assertion; `undefined` when it is not JSON. */
  json(): { ok: true; value: unknown } | { ok: false; reason: string };
}

export type ParseResult<S> = { ok: true; spec: S } | { ok: false; reason: string };

/** A kind of assertion. Another package can register its own (WB-EXT-04) without changing the engine. */
export interface AssertionType<S = unknown> {
  type: string;
  parse(spec: unknown): ParseResult<S>;
  evaluate(spec: S, context: AssertionContext): AssertionOutcome;
}

export interface AssertionRegistry {
  register<S>(type: AssertionType<S>): void;
  has(type: string): boolean;
  evaluate(spec: unknown, context: AssertionContext): AssertionOutcome;
}

export function createAssertionRegistry(): AssertionRegistry {
  const types = new Map<string, AssertionType<never>>();
  return {
    register(type) {
      if (types.has(type.type)) throw new Error(`Assertion type "${type.type}" is already registered.`);
      types.set(type.type, type as AssertionType<never>);
    },
    has: (type) => types.has(type),
    evaluate(spec, context) {
      const name = typeof spec === 'object' && spec !== null ? (spec as { type?: unknown }).type : undefined;
      const entry = typeof name === 'string' ? types.get(name) : undefined;
      if (!entry) return { verdict: 'not_checked', reason: 'This kind of check is not known.' };
      const parsed = entry.parse(spec);
      if (!parsed.ok) return { verdict: 'not_checked', reason: parsed.reason };
      try {
        return entry.evaluate(parsed.spec as never, context);
      } catch {
        // An evaluator must never turn a bug into a pass.
        return { verdict: 'not_checked', reason: 'The check could not run.' };
      }
    },
  };
}

export function createAssertionContext(response: AssertionResponse): AssertionContext {
  let cached: ReturnType<AssertionContext['json']> | undefined;
  return {
    response,
    json() {
      if (cached) return cached;
      if (response.truncated) cached = { ok: false, reason: 'The response body was truncated.' };
      else if (response.body.trim() === '') cached = { ok: false, reason: 'The response has no body.' };
      else {
        try {
          cached = { ok: true, value: JSON.parse(response.body) };
        } catch {
          cached = { ok: false, reason: 'The response body is not JSON.' };
        }
      }
      return cached;
    },
  };
}
