/**
 * Import to a running suite against a real OAuth provider (Keycloak), then feature switches and runs asked for
 * in the Admin Console. Needs Keycloak with fixtures/bhramastra-realm.json:
 *   docker run -d --name bhramastra-e2e-keycloak -p 127.0.0.1:8085:8080 -e KC_BOOTSTRAP_ADMIN_USERNAME=admin \
 *     -e KC_BOOTSTRAP_ADMIN_PASSWORD=admin -v "$PWD/e2e-backend/fixtures/bhramastra-realm.json:/opt/keycloak/data/import/bhramastra-realm.json" \
 *     quay.io/keycloak/keycloak:26.0 start-dev --import-realm
 */
import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { startOrdersApi, ordersSpec } from './fixtures/ordersApi';
import { ADMIN_URL, PASSWORD, createAccount, launchExtension, openPanel, rpcOk, signInInPanel } from './support';

const ISSUER = `${process.env.E2E_KEYCLOAK_URL ?? 'http://127.0.0.1:8085'}/realms/bhramastra`;

const count = async (panel: Page, verdict: string) => Number((await panel.getByTestId(`api-count-${verdict}`).locator('strong').textContent()) ?? -1);

const shownRun = (panel: Page) => panel.evaluate(() => document.querySelector('[data-testid="api-results"]')?.getAttribute('data-run') ?? '');

/** Runs the open suite and waits for this run's results, not the ones already on the page. */
async function runSuite(panel: Page, writes = true) {
  const previous = await shownRun(panel);
  await panel.getByTestId('api-run').click();
  if (writes) await panel.getByRole('button', { name: 'Run them' }).click();
  await expect.poll(async () => (await shownRun(panel)) || previous, { timeout: 60_000 }).not.toBe(previous);
}

const failures = async (panel: Page) =>
  panel.getByTestId('api-result').filter({ hasText: 'Failed' }).allInnerTexts();

test('import, sign in with OAuth, run, check, share, run from the console, and switch features off', async ({ page }) => {
  test.setTimeout(300_000);
  const reachable = await fetch(`${ISSUER}/.well-known/openid-configuration`).then((r) => r.ok, () => false);
  test.skip(!reachable, `No Keycloak at ${ISSUER}; see the top of this file.`);

  const api = await startOrdersApi(ISSUER);
  const owner = await createAccount('api-owner');
  const tester = await createAccount('api-tester');
  const workspaceId = await rpcOk<string>(owner.client, 'create_workspace', { p_name: 'API E2E' });
  const [invite] = await rpcOk<{ id: string }[]>(owner.client, 'invite_members', { p_workspace: workspaceId, p_emails: [tester.email], p_role: 'tester' });
  await rpcOk(tester.client, 'accept_invite', { p_invite: invite!.id });

  const { context, extensionId } = await launchExtension();
  try {
    const panel = await openPanel(context, extensionId);
    const panelErrors: string[] = [];
    panel.on('pageerror', (e) => panelErrors.push(e.message));
    await signInInPanel(panel, tester.email);

    // Import: nothing is sent to the API.
    await panel.getByTestId('tab-review').click();
    await panel.getByTestId('api-import-open').click();
    await panel.getByTestId('api-file').setInputFiles({ name: 'orders.yaml', mimeType: 'text/yaml', buffer: Buffer.from(ordersSpec(api.url, ISSUER)) });
    await panel.getByTestId('api-create-suite').click();
    await panel.getByTestId('api-open-suite').click();
    await expect(panel.getByTestId('api-suite')).toBeVisible();
    expect(api.seen).toHaveLength(0);

    // OAuth client credentials against Keycloak.
    await expect(panel.getByTestId('api-auth-type')).toHaveValue('oauthClient');
    await panel.getByLabel('Client ID').fill('bh-m2m');
    await panel.getByLabel('Client secret', { exact: true }).fill('m2m-secret');
    await panel.getByTestId('api-allow-writes').check();
    await runSuite(panel);
    expect(await failures(panel), 'first run').toEqual([]);
    expect(await count(panel, 'passed')).toBeGreaterThan(8);
    await expect(panel.getByTestId('api-result').filter({ hasText: 'it is gone' })).toContainText('Passed');
    expect(api.seen.some((s) => s.auth === 'valid')).toBe(true);
    expect(api.seen.some((s) => s.auth === 'none')).toBe(true);
    expect(api.seen.some((s) => s.auth === 'invalid')).toBe(true);

    // Test data editor and a business rule, checked on the next run.
    await panel.getByTestId('api-test-data').locator('summary').first().click();
    await panel.getByTestId('api-test-data').getByText('POST /orders').click();
    await panel.getByLabel('Body for POST /orders').fill('{"name":"e2e {{$run}}","qty":3}');
    await panel.getByTestId('api-body-save').first().click();
    await panel.getByTestId('api-rules').locator('summary').click();
    await panel.getByLabel('Operation').selectOption('POST /orders');
    await panel.getByLabel('Rule', { exact: true }).fill('total == qty * price');
    await panel.getByTestId('api-rule-add').click();
    await runSuite(panel);
    expect(await failures(panel), 'with the rule').toEqual([]);
    const created = panel.getByTestId('api-result').filter({ hasText: 'POST /orders: valid request' });
    await created.getByRole('button').first().click();
    await expect(created).toContainText('✓ Rule: total == qty * price');

    // The baseline learned from the list is shown and can be changed.
    const listed = panel.getByTestId('api-result').filter({ hasText: 'GET /orders: valid request' }).first();
    await listed.getByRole('button').first().click();
    await expect(listed).toContainText('Response matches the baseline');

    // The token of the first run has expired by now; it must be refused, and only reads carry it.
    await panel.waitForTimeout(30_000);
    const before = api.seen.length;
    await runSuite(panel);
    const old = api.seen.slice(before).filter((s) => s.auth === 'expired');
    expect(old.length).toBeGreaterThan(0);
    expect(old.every((s) => s.method === 'GET')).toBe(true);
    await expect(panel.getByTestId('api-result').filter({ hasText: 'an expired token is refused' }).first()).toContainText('Passed');
    expect(await failures(panel), 'with an expired token').toEqual([]);

    // Share with the team, then ask for a run from the console.
    await panel.getByTestId('api-share').locator('summary').click();
    await panel.getByTestId('api-share-team').click();
    await expect(panel.getByTestId('api-share')).toContainText('Shared with API E2E');

    await page.goto(`${ADMIN_URL}/#/api-suites`);
    await page.getByLabel('Email').fill(tester.email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const card = page.getByTestId('api-suite').filter({ hasText: 'Orders' });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Your side panel is connected.')).toBeVisible({ timeout: 20_000 });
    const sentBefore = api.seen.length;
    await card.getByRole('button', { name: 'Run Orders' }).click();
    await expect(card.getByTestId('api-run-status')).toContainText('Finished', { timeout: 60_000 });
    await expect(card.getByTestId('api-run-status')).toContainText('0 failed');
    // Writes were not asked for, so only reads reached the API.
    expect(api.seen.slice(sentBefore).every((s) => s.method === 'GET')).toBe(true);
    await expect(card).toContainText(`by ${tester.name}`);

    // What the team stored holds no credential.
    const stored = JSON.stringify(await rpcOk(owner.client, 'api_suites', { p_workspace: workspaceId }));
    expect(stored).not.toContain('m2m-secret');
    expect(stored).not.toContain('eyJ');

    // The same shared suite from the command line, as CI runs it (needs `pnpm build:server`).
    const [shared] = await rpcOk<{ suite: unknown }[]>(tester.client, 'api_suites', { p_workspace: workspaceId });
    const file = test.info().outputPath('orders.suite.json');
    await writeFile(file, JSON.stringify(shared!.suite));
    const cli = (secret: string) =>
      promisify(execFile)('node', ['dist-server/api-run.mjs', file], { env: { ...process.env, BHRAMASTRA_SECRET_CLIENTSECRET: secret, BHRAMASTRA_ALLOW_WRITES: 'true' } })
        .then((done) => ({ code: 0, out: done.stdout + done.stderr }), (error: { code: number; stdout: string; stderr: string }) => ({ code: error.code, out: error.stdout + error.stderr }));
    const good = await cli('m2m-secret');
    expect(good.code, good.out).toBe(0);
    expect(good.out).not.toContain('m2m-secret');
    expect((await cli('wrong')).code).not.toBe(0);

    // The owner switches features off for the tester, in the console.
    const ownerPage = await (await page.context().browser()!.newContext()).newPage();
    await ownerPage.goto(`${ADMIN_URL}/#/features`);
    await ownerPage.getByLabel('Email').fill(owner.email);
    await ownerPage.getByLabel('Password').fill(PASSWORD);
    await ownerPage.getByRole('button', { name: 'Sign in', exact: true }).click();
    await ownerPage.getByTestId('feature-person').selectOption(tester.id);
    for (const name of ['Scan', 'API suites']) {
      await ownerPage.getByRole('switch', { name }).click();
      await expect(ownerPage.getByRole('switch', { name })).toHaveAttribute('aria-checked', 'false');
    }

    await panel.bringToFront();
    await panel.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(panel.getByTestId('tab-scan')).toBeHidden();
    await expect(panel.getByTestId('repo-tab-api')).toBeHidden();
    await page.reload();
    await expect(page.getByText('A workspace admin has switched this feature off for you.')).toBeVisible();
    const refused = await tester.client.rpc('api_suites', { p_workspace: workspaceId });
    expect(refused.error?.message).toContain('switched off');

    await ownerPage.getByRole('switch', { name: 'Scan' }).click();
    await panel.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(panel.getByTestId('tab-scan')).toBeVisible();

    expect(panelErrors).toEqual([]);
  } finally {
    await context.close();
    await api.close();
  }
});

test('the other OAuth sign-ins work against the provider: password, and the sign-in window', async () => {
  test.setTimeout(180_000);
  const reachable = await fetch(`${ISSUER}/.well-known/openid-configuration`).then((r) => r.ok, () => false);
  test.skip(!reachable, `No Keycloak at ${ISSUER}.`);
  const api = await startOrdersApi(ISSUER);
  const tester = await createAccount('api-oauth');
  const { context, extensionId } = await launchExtension();
  try {
    const panel = await openPanel(context, extensionId);
    await signInInPanel(panel, tester.email);
    await panel.getByTestId('tab-review').click();
    await panel.getByTestId('api-import-open').click();
    await panel.getByTestId('api-file').setInputFiles({ name: 'orders.yaml', mimeType: 'text/yaml', buffer: Buffer.from(ordersSpec(api.url, ISSUER)) });
    await panel.getByTestId('api-create-suite').click();
    await panel.getByTestId('api-open-suite').click();

    await panel.getByTestId('api-auth-type').selectOption('oauthPassword');
    await panel.getByLabel('Token URL').fill(`${ISSUER}/protocol/openid-connect/token`);
    await panel.getByLabel('Client ID').fill('bh-app');
    await panel.getByLabel('Username', { exact: true }).fill('alice');
    await panel.getByLabel('Password', { exact: true }).fill('alice-pass');
    await panel.getByText('A second user (optional)').click();
    await panel.getByLabel('Second user: Username').fill('bob');
    await panel.getByLabel('Second user: Password').fill('bob-pass');
    await panel.getByTestId('api-allow-writes').check();
    await runSuite(panel);
    expect(await failures(panel), 'password grant').toEqual([]);
    await expect(panel.getByTestId('api-result').filter({ hasText: 'another user cannot read it' })).toContainText('Passed');

    // A wrong password stops the run with a message and sends nothing to the API.
    await panel.locator('summary', { hasText: 'Setup' }).click();
    await panel.getByLabel('Password', { exact: true }).fill('wrong');
    const before = api.seen.length;
    await panel.getByTestId('api-run').click();
    await panel.getByRole('button', { name: 'Run them' }).click();
    await expect(panel.getByTestId('api-run-error')).toContainText('Sign-in was refused');
    expect(api.seen.length).toBe(before);

    // Authorization code with PKCE, in Chrome's own sign-in window.
    await panel.getByTestId('api-auth-type').selectOption('oauthCode');
    await panel.getByLabel('Authorization URL').fill(`${ISSUER}/protocol/openid-connect/auth`);
    await panel.getByTestId('api-allow-writes').uncheck();
    const popup = context.waitForEvent('page', { timeout: 20_000 }).catch(() => null);
    const previous = await shownRun(panel);
    await panel.getByTestId('api-run').click();
    const signIn = await popup;
    test.info().annotations.push({ type: 'sign-in window', description: signIn ? 'driven by the test' : 'not reachable by the test' });
    expect(signIn, 'the sign-in window of chrome.identity').not.toBeNull();
    await signIn!.getByLabel('Username or email').fill('alice');
    await signIn!.locator('#password').fill('alice-pass');
    await signIn!.locator('#kc-login').click();
    await expect.poll(async () => (await shownRun(panel)) || previous, { timeout: 60_000 }).not.toBe(previous);
    await expect(panel.getByTestId('api-run-error')).toHaveCount(0);
    expect(await failures(panel), 'sign-in window').toEqual([]);
  } finally {
    await context.close();
    await api.close();
  }
});
