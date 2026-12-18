import { MAX_WORKERS, type SuiteAuth, type SuiteRunRequest } from '../../../src/regression/protocol.ts';
import { MAX_RECORDING_ITEMS, MAX_TEXT, MAX_TYPED, MAX_RUN_STEPS, tooManyItemsMessage, tooManyStepsMessage } from '../../../src/regression/limits.ts';
import { normalizeBaseUrl } from '../../../src/regression/suite.ts';
import { ELEMENT_CHECKPOINT_KINDS } from '../../../src/shared/checkpointKinds.ts';
import { validateGesture } from '../../../src/gestures/validate.ts';
import { validatePdfSpec } from '../../../src/pdf/validate.ts';
import { validateTableSpec } from '../../../src/tables/validate.ts';
import type { TestCase } from '../../../src/testcase/types.ts';
import { PROFILE_RE } from './auth.ts';

export const MAX_SUITE_ITEMS = 200;
export const MAX_STEPS_PER_TEST = MAX_RUN_STEPS;
export const MAX_ITEMS_PER_RECORDING = MAX_RECORDING_ITEMS;
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
/** A test case, or one data row's run of it (`<test case id>::<row id>`, see src/testcase/dataSets.ts). */
const TEST_CASE_ID_RE = /^[A-Za-z0-9_-]{1,100}(?:::[A-Za-z0-9_-]{1,100})?$/;
const ACTION_KINDS = new Set(['click', 'input', 'hover', 'navigation', 'checkpoint']);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown, max = MAX_TEXT): v is string => typeof v === 'string' && v.length <= max;
const optStr = (v: unknown, max = MAX_TEXT) => v === undefined || isStr(v, max);
const optObj = (v: unknown) => v === undefined || isObj(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string };
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error });

function validAction(a: unknown): boolean {
  if (!isObj(a)) return false;
  return (
    isStr(a.id, 200) && isNum(a.step) && isNum(a.timestamp) && typeof a.kind === 'string' && ACTION_KINDS.has(a.kind) &&
    isStr(a.label) && isStr(a.selector) && isStr(a.result) && optStr(a.frameSelector) && optStr(a.inputValue, MAX_TYPED) &&
    optStr(a.elementType, 100) && optStr(a.aiLabel) && optStr(a.pageName, 500) && optObj(a.locator) && optObj(a.outcome) &&
    validWaits(a.waits) && (a.gesture === undefined || validateGesture(a.gesture))
  );
}

function validWaits(w: unknown): boolean {
  if (w === undefined) return true;
  if (!isObj(w)) return false;
  const responses = w.responses;
  const loaders = w.loadersHidden;
  if (responses !== undefined && (!Array.isArray(responses) || responses.length > 20 || !responses.every((r) => isObj(r) && isStr(r.method, 10) && isStr(r.path, 400)))) return false;
  if (loaders !== undefined && (!Array.isArray(loaders) || loaders.length > 20 || !loaders.every((s) => isStr(s, 400)))) return false;
  return true;
}

/** The kinds a recording may carry: element kinds, and `table` only with a valid, bounded payload. Anything else fails closed. */
function validKind(kind: unknown, table: unknown, pdf?: unknown): boolean {
  if (typeof kind !== 'string') return false;
  if ((ELEMENT_CHECKPOINT_KINDS as string[]).includes(kind)) return true;
  if (kind !== 'table' && kind !== 'pdf') return false;
  const spec = kind === 'pdf' ? pdf : table;
  if ((kind === 'pdf' ? validatePdfSpec(spec) : validateTableSpec(spec)).length > 0) return false;
  try {
    return JSON.stringify(spec).length <= MAX_TEXT;
  } catch {
    return false;
  }
}

function validCheckpoint(c: unknown): boolean {
  if (!isObj(c)) return false;
  return (
    isStr(c.id, 200) && validKind(c.kind, c.table, c.pdf) && isStr(c.selector) &&
    isStr(c.expectedValue) && isStr(c.actualValue) && isNum(c.createdAt) && optStr(c.frameSelector) && optObj(c.locator)
  );
}

function validStep(s: unknown): boolean {
  if (!isObj(s)) return false;
  return (
    isStr(s.id, 200) && isNum(s.step) && typeof s.included === 'boolean' && isStr(s.action) && isStr(s.expected) &&
    isStr(s.assertValue) && isStr(s.target) && optStr(s.actionId, 200) && optStr(s.frameSelector) &&
    (s.assertion === null || validKind(s.assertion, s.table, s.pdf))
  );
}

/** Structural check of one authorized test case and its recording. Nothing in it is ever executed. */
export function validateTestCase(raw: unknown): Validated<TestCase> {
  if (!isObj(raw)) return bad('Test case must be an object.');
  if (typeof raw.id !== 'string' || !TEST_CASE_ID_RE.test(raw.id)) return bad('Test case id is missing or invalid.');
  if (!isStr(raw.title, 500)) return bad('Test case title is missing.');
  if (raw.status !== 'approved') return bad(`"${String(raw.title).slice(0, 80)}" is not authorized, so it cannot run.`);
  if (Array.isArray(raw.steps) && raw.steps.length > MAX_STEPS_PER_TEST) return bad(tooManyStepsMessage(raw.title, raw.steps.length, MAX_STEPS_PER_TEST));
  if (!Array.isArray(raw.steps) || raw.steps.length === 0 || !raw.steps.every(validStep)) {
    return bad(`"${raw.title.slice(0, 80)}" has invalid steps.`);
  }
  const rec = raw.recording;
  if (!isObj(rec) || !isObj(rec.session)) return bad(`"${raw.title.slice(0, 80)}" has no stored recording.`);
  const s = rec.session;
  if (!isStr(s.origin, 2000) || !isStr(s.entryRoute, 2000) || !isStr(s.targetLabel, 500) || !optStr(s.baseUrl, 2000)) {
    return bad(`"${raw.title.slice(0, 80)}" has an invalid recording session.`);
  }
  if (!Array.isArray(rec.actions) || !Array.isArray(rec.checkpoints)) return bad(`"${raw.title.slice(0, 80)}" has an invalid recording.`);
  if (rec.actions.length + rec.checkpoints.length > MAX_ITEMS_PER_RECORDING) {
    return bad(tooManyItemsMessage(raw.title, rec.actions.length + rec.checkpoints.length));
  }
  if (!rec.actions.every(validAction) || !rec.checkpoints.every(validCheckpoint)) return bad(`"${raw.title.slice(0, 80)}" has an invalid recorded step.`);
  return { ok: true, value: raw as unknown as TestCase };
}

const AUTH_PATH_RE = /^\/[^\s\u0000-\u001f]{0,299}$/;
const PROVIDERS = new Set(['form', 'github', 'microsoft', 'google']);

export function validateAuth(raw: unknown): Validated<SuiteAuth | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  if (!isObj(raw)) return bad('auth must be an object.');
  if (typeof raw.profile !== 'string' || !PROFILE_RE.test(raw.profile)) return bad('auth.profile is invalid.');
  for (const key of ['loginPath', 'probePath'] as const) {
    const v = raw[key];
    if (v !== undefined && (typeof v !== 'string' || !AUTH_PATH_RE.test(v))) return bad(`auth.${key} must be a path that starts with /.`);
  }
  if (raw.provider !== undefined && (typeof raw.provider !== 'string' || !PROVIDERS.has(raw.provider))) return bad('auth.provider is not supported.');
  for (const key of ['usernameSelector', 'passwordSelector', 'submitSelector'] as const) {
    const v = raw[key];
    if (v !== undefined && (typeof v !== 'string' || v.length === 0 || v.length > 300)) return bad(`auth.${key} is invalid.`);
  }
  let credentials: SuiteAuth['credentials'];
  if (raw.credentials !== undefined) {
    const c = raw.credentials;
    if (!isObj(c) || typeof c.username !== 'string' || typeof c.password !== 'string' || !c.username || !c.password || c.username.length > 300 || c.password.length > 500) {
      return bad('auth.credentials needs a username and a password.');
    }
    credentials = { username: c.username, password: c.password };
  }
  return {
    ok: true,
    value: {
      profile: raw.profile,
      ...(typeof raw.loginPath === 'string' ? { loginPath: raw.loginPath } : {}),
      ...(typeof raw.probePath === 'string' ? { probePath: raw.probePath } : {}),
      ...(typeof raw.provider === 'string' ? { provider: raw.provider as SuiteAuth['provider'] } : {}),
      ...(typeof raw.usernameSelector === 'string' ? { usernameSelector: raw.usernameSelector } : {}),
      ...(typeof raw.passwordSelector === 'string' ? { passwordSelector: raw.passwordSelector } : {}),
      ...(typeof raw.submitSelector === 'string' ? { submitSelector: raw.submitSelector } : {}),
      ...(credentials ? { credentials } : {}),
    },
  };
}

export function validateSuiteRunRequest(raw: unknown): Validated<SuiteRunRequest> {
  if (!isObj(raw)) return bad('Request body must be an object.');
  if (typeof raw.suiteId !== 'string' || !ID_RE.test(raw.suiteId)) return bad('suiteId is missing or invalid.');
  let baseUrl: string | undefined;
  if (raw.baseUrl !== undefined && raw.baseUrl !== '') {
    if (typeof raw.baseUrl !== 'string') return bad('baseUrl must be text.');
    const parsed = normalizeBaseUrl(raw.baseUrl);
    if (!parsed.ok) return bad(parsed.error);
    baseUrl = parsed.value || undefined;
  }
  if (raw.headed !== undefined && typeof raw.headed !== 'boolean') return bad('headed must be true or false.');
  if (raw.workers !== undefined && (!Number.isInteger(raw.workers) || (raw.workers as number) < 1 || (raw.workers as number) > MAX_WORKERS)) {
    return bad(`workers must be a whole number from 1 to ${MAX_WORKERS}.`);
  }
  if (raw.suiteName !== undefined && (typeof raw.suiteName !== 'string' || raw.suiteName.length > 100)) return bad('suiteName is too long.');
  const auth = validateAuth(raw.auth);
  if (!auth.ok) return auth;
  if (raw.stepPassword !== undefined && (typeof raw.stepPassword !== 'string' || !raw.stepPassword || raw.stepPassword.length > 500)) return bad('stepPassword is invalid.');
  if (!Array.isArray(raw.items) || raw.items.length === 0) return bad('Add at least one authorized test case to run.');
  if (raw.items.length > MAX_SUITE_ITEMS) return bad(`A suite can run at most ${MAX_SUITE_ITEMS} test cases at once.`);
  const items: { testCase: TestCase }[] = [];
  const seen = new Set<string>();
  for (const item of raw.items) {
    if (!isObj(item)) return bad('Each item must be an object.');
    const tc = validateTestCase(item.testCase);
    if (!tc.ok) return tc;
    if (seen.has(tc.value.id)) return bad('The same test case is listed twice.');
    seen.add(tc.value.id);
    items.push({ testCase: tc.value });
  }
  return {
    ok: true,
    value: {
      suiteId: raw.suiteId,
      ...(typeof raw.suiteName === 'string' && raw.suiteName.trim() ? { suiteName: raw.suiteName.trim() } : {}),
      ...(baseUrl ? { baseUrl } : {}),
      ...(raw.headed ? { headed: true } : {}),
      ...(typeof raw.workers === 'number' && raw.workers > 1 ? { workers: raw.workers } : {}),
      ...(auth.value ? { auth: auth.value } : {}),
      ...(typeof raw.stepPassword === 'string' ? { stepPassword: raw.stepPassword } : {}),
      items,
    },
  };
}
