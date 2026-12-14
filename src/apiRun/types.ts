/**
 * What an automated API suite holds and what a run of it produces. No credential is ever part of these shapes:
 * secrets are passed to a run separately and kept only in memory.
 */
import type { AuthScheme, SchemaNode } from '../apiImport/types';

export interface FieldCheck {
  /** "data.items.0.id" */
  path: string;
  /** Absent: the field only has to exist. */
  equals?: unknown;
}

/** The validation checks of one case. The tester may change any of them. */
export interface ApiExpect {
  /** "201", "2XX" or "4XX". Absent: not documented, so the result needs a person. */
  status?: string;
  contentType?: string;
  schema?: SchemaNode;
  headers?: string[];
  maxMs?: number;
  fields?: FieldCheck[];
  /** Only a server error fails. */
  robust?: boolean;
  /** What each response field was learned to be (see baseline.ts). */
  rules?: FieldRule[];
}

export type FieldMode = 'exact' | 'echo' | 'oneOf' | 'format' | 'type' | 'exists' | 'ignore';

export interface FieldRule {
  /** "items[*].price" */
  path: string;
  mode: FieldMode;
  type: string;
  /** For `exact`: the value. For `oneOf`: the allowed values. */
  values?: unknown[];
  format?: string;
  /** Why this rule was chosen. */
  reason: string;
  /** It stayed the same while learning, so the tester may want it exact. */
  maybeStatic?: unknown;
}

export interface ApiSuiteItem {
  /** The id of the test case that describes it. */
  id: string;
  title: string;
  operationKey: string;
  kind: string;
  method: string;
  path: string;
  pathValues: Record<string, unknown>;
  query: Record<string, unknown>;
  headers: Record<string, unknown>;
  body?: unknown;
  contentType?: string;
  expect: ApiExpect;
  authMode?: 'none' | 'invalid';
  secured?: boolean;
  /** The names of the body fields the file declares. */
  sends?: string[];
}

export type AuthType = 'none' | 'apiKey' | 'bearer' | 'basic' | 'login' | 'oauthClient' | 'oauthPassword' | 'oauthCode';

/** Everything about signing in that is not a secret. Keys are the fields the chosen strategy asks for. */
export interface AuthConfig {
  type: AuthType;
  values: Record<string, string>;
}

export interface ApiSuite {
  id: string;
  name: string;
  sourceKey: string;
  baseUrl: string;
  auth: AuthConfig;
  /** Values for `{{variables}}` that are not secrets. */
  variables: Record<string, string>;
  authSchemes: AuthScheme[];
  items: ApiSuiteItem[];
  createdAt: number;
  /** Off: no create, read, update, delete journeys. */
  flows?: boolean;
  rules?: BusinessRule[];
}

/** Something that must be true of a successful answer, such as `total == sum(items[*].price)`. */
export interface BusinessRule {
  id: string;
  operationKey: string;
  expression: string;
}

export type Verdict = 'passed' | 'failed' | 'review' | 'skipped';

export interface CheckResult {
  label: string;
  verdict: 'passed' | 'failed' | 'review';
  detail?: string;
}

export interface ApiItemResult {
  itemId: string;
  title: string;
  verdict: Verdict;
  /** "POST https://api.test/payments", without credentials. */
  request: string;
  status?: number;
  ms?: number;
  /** A short, redacted part of the response. */
  response?: string;
  checks: CheckResult[];
  /** Why it was not run or could not be. */
  note?: string;
  /** A baseline learned from this call, to be saved in the suite. */
  learned?: FieldRule[];
}

export interface ApiRun {
  id: string;
  suiteId: string;
  startedAt: number;
  baseUrl: string;
  results: ApiItemResult[];
}
