import { isPasswordStep, siteOriginOf } from '../services/exportService';
import { planTestCase } from '../testcase/export';
import { removedInput } from '../testdata/removed';
import { hasRecording } from '../testcase/recording';
import type { TestCase } from '../testcase/types';
import type { Suite } from './types';

/** Where a CI job reads a value from: a plain repository variable or an encrypted secret. */
export type CiEnvSource = 'var' | 'secret';

export interface CiEnvRequirement {
  /** Environment variable the specs read, and the name of the GitHub variable or secret that fills it. */
  name: string;
  source: CiEnvSource;
  /** One line for the README, saying what to put in it. */
  purpose: string;
  /** Titles of the test cases that read it, in suite order. Empty for suite-wide values. */
  usedBy: string[];
}

export interface CiEnvPlan {
  /** Every value the exported suite reads, suite-wide ones first. */
  env: CiEnvRequirement[];
  /** The suite signs in: CI rebuilds auth.json from the AUTH_STATE secret before the tests run. */
  loginState: boolean;
}

/** The secret that holds a saved login (the contents of auth.json). */
export const AUTH_STATE_SECRET = 'AUTH_STATE';
/** Recorded password steps read the password from here (see exportService). */
export const STEP_PASSWORD_ENV = 'BH_STEP_PASS';

/** Names written into the workflow YAML. Anything else is left out rather than quoted. */
const SAFE_ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/** A suite signs in when it has a saved login on this computer or a login set up for the workspace. */
export function suiteNeedsLogin(suite: Pick<Suite, 'authProfile' | 'login'>): boolean {
  return !!(suite.authProfile || suite.login);
}

/**
 * The secret values one test case reads at run time, worked out from its reviewed steps: a password typed into a
 * password field (never recorded) and test-data variables with no value in the spec. Values the spec carries are not
 * listed. Steps on a sign-in provider's page are skipped by a signed-in run, so their password is needed only
 * when the suite does not sign in first.
 */
export function testCaseSecrets(tc: TestCase, signedIn: boolean): { name: string; purpose: string }[] {
  if (!hasRecording(tc)) return [];
  const { session, actions, checkpoints } = tc.recording;
  const { outActions } = planTestCase(tc, actions, checkpoints);
  const out: { name: string; purpose: string }[] = [];
  if (outActions.some((a) => isPasswordStep(a) && !siteOriginOf(a) && (!a.pageOrigin || !signedIn))) {
    out.push({ name: STEP_PASSWORD_ENV, purpose: 'Password the recorded steps type. It is never stored in the specs.' });
  }
  for (const action of outActions) {
    const removed = removedInput(action);
    if (removed && !out.some((o) => o.name === removed.name)) {
      out.push({ name: removed.name, purpose: `${removed.field} (removed when the test case was shared).` });
    }
  }
  const used = new Set(outActions.map((a) => a.dataRef).filter((ref): ref is string => !!ref));
  for (const v of session.testData ?? []) {
    // No value in the spec: a secret, or a value removed when the test case was shared.
    if ((v.secret || !v.defaultValue) && used.has(v.name)) {
      out.push({ name: v.envName, purpose: `${v.fieldLabel || v.kind} (${v.secret ? 'secret test data' : 'test data that is not shared'}).` });
    }
  }
  return out;
}

/**
 * What a CI job must provide for the exported suite to run unchanged: always BASE_URL, plus only the secrets
 * that these test cases read. Pure, so the workflow and the README are written from the same list.
 */
export function ciEnvPlan(suite: Pick<Suite, 'authProfile' | 'login'>, testCases: readonly TestCase[]): CiEnvPlan {
  const loginState = suiteNeedsLogin(suite);
  const env: CiEnvRequirement[] = [
    { name: 'BASE_URL', source: 'var', purpose: 'Address of the environment to test, e.g. https://staging.example.com.', usedBy: [] },
  ];
  const byName = new Map<string, CiEnvRequirement>();
  for (const tc of testCases) {
    for (const secret of testCaseSecrets(tc, loginState)) {
      if (!SAFE_ENV_NAME.test(secret.name)) continue;
      const known = byName.get(secret.name);
      if (known) {
        if (!known.usedBy.includes(tc.title)) known.usedBy.push(tc.title);
        continue;
      }
      const entry: CiEnvRequirement = { name: secret.name, source: 'secret', purpose: secret.purpose, usedBy: [tc.title] };
      byName.set(secret.name, entry);
      env.push(entry);
    }
  }
  return { env, loginState };
}
