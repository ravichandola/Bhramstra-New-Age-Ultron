import type { ApiOperation, SchemaNode } from '../types';

/** The request a case sends, as far as the source file describes it. */
export interface ApiRequest {
  pathValues: Record<string, unknown>;
  query: Record<string, unknown>;
  headers: Record<string, unknown>;
  body?: unknown;
}

export interface Expectation {
  status?: string;
  contentType?: string;
  checks: string[];
  schema?: SchemaNode;
}

export type ScenarioKind = 'happy' | 'example' | 'missing' | 'type' | 'format' | 'enum' | 'boundary' | 'auth' | 'notFound' | 'robust' | 'pairwise';

export interface ApiScenario {
  /** Stable across re-imports: the kind and what it varies. */
  id: string;
  kind: ScenarioKind;
  title: string;
  request: ApiRequest;
  expected: Expectation;
  /** What in the source file this case rests on. */
  evidence: string[];
  /** Anything unknown or inferred. Empty means the case is ready. */
  needsReview: string[];
  /** Sent without the sign-in, or with a wrong one. */
  authMode?: 'none' | 'invalid';
  /** Only that the server does not fail is asserted. */
  robust?: boolean;
}

/** What every rule starts from. */
export interface RuleContext {
  operation: ApiOperation;
  /** A valid request, from a saved example or derived from the schema. */
  base: ApiRequest;
  /** Setup data the file does not give, such as a required id. */
  baseGaps: string[];
}

/** One kind of scenario. To add a kind, write a rule and add it to `DEFAULT_RULES`. */
export interface ScenarioRule {
  generate(context: RuleContext): ApiScenario[];
}
