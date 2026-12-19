import { describe, expect, it } from 'vitest';
import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession, TestVariable } from '../../types/session';
import { AUTH_STATE_SECRET, ciEnvPlan, STEP_PASSWORD_ENV, suiteNeedsLogin, testCaseSecrets } from '../ciEnv';
import { buildCiProject } from '../ciExport';
import { renderCiSetup, renderWorkflow } from '../ciWorkflow';
import { addItems, newSuite, syncSuiteItems } from '../suite';

const apiKey: TestVariable = { name: 'apiKey', envName: 'TEST_API_KEY', kind: 'token', secret: true, fieldLabel: 'API key', defaultValue: '' };
const email: TestVariable = { name: 'email', envName: 'TEST_EMAIL', kind: 'email', secret: false, fieldLabel: 'Email', defaultValue: 'a@b.co' };

const session = (testData: TestVariable[] = []) => ({
  id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [], testData,
}) as unknown as RecordingSession;

const step = (id: string, extra: Partial<ActionItem>): ActionItem => ({
  id, sessionId: 's1', step: 1, kind: 'click', label: 'button "Go"', timestamp: Number(id.replace(/\D/g, '')) || 1,
  selector: `[data-testid="${id}"]`, durationMs: 0, result: 'Clicked', ...extra,
});
const click = step('a1', {});
const password = step('a2', { kind: 'input', label: 'Password', elementType: 'password', result: 'Typed' });
const providerPassword = { ...password, id: 'a3', timestamp: 3, pageOrigin: 'https://login.microsoftonline.com' };
const secretInput = step('a4', { kind: 'input', label: 'API key', inputValue: '', dataRef: 'apiKey', result: 'Typed' });
const emailInput = step('a5', { kind: 'input', label: 'Email', inputValue: 'a@b.co', dataRef: 'email', result: 'Typed' });

function approved(id: string, title: string, actions: ActionItem[], testData: TestVariable[] = []): TestCase {
  const s = session(testData);
  const tc = generateTestCase(s, actions, []);
  return { ...tc, id, sessionId: id, title, status: 'approved', reviewer: 'Rita', decidedAt: 1, recording: snapshotRecording(s, actions, []) };
}

describe('testCaseSecrets', () => {
  it('asks for the step password only when a kept step types one', () => {
    expect(testCaseSecrets(approved('t1', 'Plain', [click]), false)).toEqual([]);
    expect(testCaseSecrets(approved('t2', 'Login', [click, password]), false).map((s) => s.name)).toEqual([STEP_PASSWORD_ENV]);
  });

  it('skips a password on the sign-in provider when the suite signs in first', () => {
    const tc = approved('t3', 'SSO', [click, providerPassword]);
    expect(testCaseSecrets(tc, true)).toEqual([]);
    expect(testCaseSecrets(tc, false).map((s) => s.name)).toEqual([STEP_PASSWORD_ENV]);
  });

  it('does not ask for the app password for a password typed on another site', () => {
    const sitePassword = { ...password, id: 'a6', timestamp: 6, pageOrigin: 'https://other.example', pageFlow: 'site' as const };
    const tc = approved('t6', 'Other site', [click, sitePassword]);
    expect(testCaseSecrets(tc, false)).toEqual([]);
    expect(testCaseSecrets(tc, true)).toEqual([]);
  });

  it('lists secret test data the steps use, and not personal data that has a recorded value', () => {
    const tc = approved('t4', 'Key', [click, secretInput, emailInput], [apiKey, email]);
    expect(testCaseSecrets(tc, false).map((s) => s.name)).toEqual(['TEST_API_KEY']);
  });

  it('does not ask for a secret whose step the reviewer removed', () => {
    const tc = approved('t5', 'Key', [click, secretInput], [apiKey]);
    const trimmed = { ...tc, steps: tc.steps.map((s) => (s.actionId === 'a4' ? { ...s, included: false } : s)) };
    expect(testCaseSecrets(trimmed, false)).toEqual([]);
  });

  it('reads nothing from a test case without a stored recording', () => {
    expect(testCaseSecrets({ ...approved('t6', 'Old', [password]), recording: undefined }, false)).toEqual([]);
  });
});

describe('ciEnvPlan', () => {
  it('always has BASE_URL, then each secret once with every test that reads it', () => {
    const plan = ciEnvPlan({}, [approved('t1', 'One', [password]), approved('t2', 'Two', [click]), approved('t3', 'Three', [password])]);
    expect(plan.loginState).toBe(false);
    expect(plan.env.map((e) => [e.name, e.source])).toEqual([['BASE_URL', 'var'], [STEP_PASSWORD_ENV, 'secret']]);
    expect(plan.env[1]?.usedBy).toEqual(['One', 'Three']);
  });

  it('turns on the login state for a suite with a saved login or a workspace login', () => {
    expect(suiteNeedsLogin({})).toBe(false);
    expect(suiteNeedsLogin({ authProfile: 'shop' })).toBe(true);
    expect(suiteNeedsLogin({ login: { loginPath: '/login' } })).toBe(true);
  });

  it('leaves out a variable name that is not safe to write into YAML', () => {
    const bad = { ...apiKey, envName: 'TEST_X: ${{ github.token }}' };
    const plan = ciEnvPlan({}, [approved('t1', 'Bad', [secretInput], [bad])]);
    expect(plan.env.map((e) => e.name)).toEqual(['BASE_URL']);
  });
});

describe('renderWorkflow', () => {
  it('passes only BASE_URL when the suite reads no secrets', () => {
    const yml = renderWorkflow({ env: [{ name: 'BASE_URL', source: 'var', purpose: '', usedBy: [] }], loginState: false });
    expect(yml).toContain('BASE_URL: ${{ vars.BASE_URL }}');
    expect(yml).not.toContain('secrets.');
    expect(yml).not.toContain('Check secrets');
    expect(yml).not.toContain('auth.json');
  });

  it('checks, then passes, each secret and rebuilds auth.json for a signed-in suite', () => {
    const plan = ciEnvPlan({ authProfile: 'shop' }, [approved('t1', 'Login', [password, secretInput], [apiKey])]);
    const yml = renderWorkflow(plan);
    expect(yml).toContain(`${STEP_PASSWORD_ENV}: \${{ secrets.${STEP_PASSWORD_ENV} }}`);
    expect(yml).toContain('TEST_API_KEY: ${{ secrets.TEST_API_KEY }}');
    expect(yml).toContain(`for name in ${STEP_PASSWORD_ENV} TEST_API_KEY ${AUTH_STATE_SECRET}; do`);
    expect(yml).toContain(`run: printf '%s' "$${AUTH_STATE_SECRET}" > auth.json`);
    expect(yml).toContain('AUTH_STATE_PATH: auth.json');
    // The secret check runs first, before any install time is spent.
    expect(yml.indexOf('Check secrets')).toBeLessThan(yml.indexOf('actions/checkout'));
    expect(yml.indexOf('Restore login state')).toBeLessThan(yml.indexOf('npx playwright test'));
    // A secret is never expanded inside a run script.
    for (const line of yml.split('\n').filter((l) => l.includes('run:'))) expect(line).not.toContain('${{');
  });
});

describe('CI export', () => {
  const login = approved('tc1', 'Sign in', [click, password]);
  const plain = approved('tc2', 'Browse', [click]);
  const suite = (extra = {}) => ({ ...syncSuiteItems(addItems(newSuite(), [login.id, plain.id]), [login, plain]), ...extra });
  const get = (files: { path: string; content: string }[], p: string) => files.find((f) => f.path === p)?.content ?? '';

  it('writes the secrets the suite needs into the workflow and lists only those in the README', () => {
    const { files } = buildCiProject(suite(), [login, plain]);
    const yml = get(files, '.github/workflows/regression.yml');
    const readme = get(files, 'README.md');
    expect(yml).toContain(`${STEP_PASSWORD_ENV}: \${{ secrets.${STEP_PASSWORD_ENV} }}`);
    expect(readme).toContain(`| \`${STEP_PASSWORD_ENV}\` | Secret |`);
    expect(readme).toContain('| Sign in |');
    expect(readme).not.toContain(`| \`${AUTH_STATE_SECRET}\` |`);
    expect(readme).not.toContain(`\`${AUTH_STATE_SECRET}\` secret`);
  });

  it('adds AUTH_STATE for a suite that signs in', () => {
    const { files } = buildCiProject(suite({ authProfile: 'shop' }), [login, plain]);
    expect(get(files, 'README.md')).toContain(`| \`${AUTH_STATE_SECRET}\` | Secret |`);
    expect(get(files, '.github/workflows/regression.yml')).toContain('Restore login state');
  });

  it('says so when the suite reads no secrets', () => {
    const only = { ...syncSuiteItems(addItems(newSuite(), [plain.id]), [plain]) };
    const { files } = buildCiProject(only, [plain]);
    expect(renderCiSetup(ciEnvPlan(only, [plain]))).toContain('This suite reads no secrets.');
    expect(get(files, 'README.md')).not.toContain(STEP_PASSWORD_ENV);
  });
});
