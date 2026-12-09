import type { AuthProvider, SuiteAuth } from '../../../src/regression/protocol.ts';

/** Fixed sign-in selectors per provider. "form" is any page with a username and password field. */
export const PROVIDER_SELECTORS: Record<AuthProvider, { username: string; password: string; next: string; submit: string }> = {
  form: {
    username: 'input[type="email"], input[name="username"], input[name="email"], input[name="login"], input[autocomplete="username"], input[type="text"]',
    password: 'input[type="password"]',
    next: 'button[type="submit"], input[type="submit"]',
    submit: 'button[type="submit"], input[type="submit"]',
  },
  github: { username: '#login_field', password: '#password', next: 'input[name="commit"]', submit: 'input[name="commit"]' },
  microsoft: { username: 'input[name="loginfmt"]', password: 'input[name="passwd"]', next: '#idSIButton9', submit: '#idSIButton9' },
  google: { username: 'input[type="email"]', password: 'input[type="password"]', next: '#identifierNext button, #identifierNext', submit: '#passwordNext button, #passwordNext' },
};

export interface SetupSpecInput {
  auth: SuiteAuth;
  /** Origin the login starts from (the suite's base URL, or the first recording's address). */
  origin: string;
  /** Where the login state is saved. Inside the auth folder, outside any report or extension storage. */
  stateFile: string;
}

const J = (value: string) => JSON.stringify(value);

/**
 * The setup project's spec. It reuses a saved login while it still works, otherwise signs in with the
 * credentials the companion process was given in its environment (BH_AUTH_USER / BH_AUTH_PASS). Credentials
 * are never part of this text. The state file is written with mode 0600.
 */
export function buildAuthSetupSpec(input: SetupSpecInput): string {
  const { auth } = input;
  const preset = PROVIDER_SELECTORS[auth.provider ?? 'form'];
  const userSel = auth.usernameSelector || preset.username;
  const passSel = auth.passwordSelector || preset.password;
  const submitSel = auth.submitSelector || preset.submit;
  return `import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

const ORIGIN = ${J(input.origin)};
const STATE_FILE = ${J(input.stateFile)};
const LOGIN_PATH = ${J(auth.loginPath || '/login')};
const PROBE_PATH = ${J(auth.probePath || '/')};

/** Logged out = the server refused, or the page is the sign-in page or shows a password box. */
async function loggedOut(page: Page, status: number | undefined): Promise<boolean> {
  if (status === 401 || status === 403) return true;
  if (new URL(page.url()).pathname.startsWith(LOGIN_PATH) && LOGIN_PATH !== PROBE_PATH) return true;
  return (await page.locator('input[type="password"]:visible').count()) > 0;
}

test('Authenticate', async ({ browser }) => {
  // 1. A saved login that still works is reused: nothing is typed.
  if (fs.existsSync(STATE_FILE)) {
    const saved = await browser.newContext({ storageState: STATE_FILE });
    const page = await saved.newPage();
    const response = await page.goto(ORIGIN + PROBE_PATH);
    await page.waitForLoadState('load').catch(() => {});
    const stale = await loggedOut(page, response?.status());
    await saved.close();
    if (!stale) {
      test.info().annotations.push({ type: 'auth', description: 'reused' });
      return;
    }
  }

  // 2. Sign in with the credentials for this run.
  const user = process.env.BH_AUTH_USER;
  const pass = process.env.BH_AUTH_PASS;
  if (!user || !pass) {
    throw new Error('There is no valid saved login. Press "Log in once" in the panel, or enter a username and password for this run.');
  }
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(ORIGIN + LOGIN_PATH);
  await page.locator(${J(userSel)}).first().fill(user);
  const password = page.locator(${J(passSel)}).first();
  if (!(await password.isVisible().catch(() => false))) {
    // Two-step sign-in (username, Next, then password).
    await page.locator(${J(preset.next)}).first().click();
    await password.waitFor({ state: 'visible', timeout: 15000 });
  }
  await password.fill(pass);
  await page.locator(${J(submitSel)}).first().click();
  ${auth.provider === 'microsoft' ? `// "Stay signed in?" prompt.\n  await page.locator('#idSIButton9').click({ timeout: 4000 }).catch(() => {});\n  ` : ''}await page.waitForURL((url) => url.origin === ORIGIN && !url.pathname.startsWith(LOGIN_PATH), { timeout: 30000 });
  const check = await page.goto(ORIGIN + PROBE_PATH);
  await page.waitForLoadState('load').catch(() => {});
  expect(await loggedOut(page, check?.status()), 'Signing in did not give access to the page that needs a login').toBe(false);

  fs.writeFileSync(STATE_FILE, JSON.stringify(await context.storageState()), { mode: 0o600 });
  fs.chmodSync(STATE_FILE, 0o600);
  await context.close();
  test.info().annotations.push({ type: 'auth', description: 'logged-in' });
});
`;
}
