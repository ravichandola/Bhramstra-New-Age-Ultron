import { expect, test } from '@playwright/test';

// Explicitly disable automatic failure artifacts as enrollment data is intentionally rendered during this flow.
test.use({ screenshot: 'off', trace: 'off', video: 'off' });

test.beforeEach(async ({ context }) => {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' || url.protocol === 'data:' ? route.continue() : route.abort();
  });
});

test.afterEach(async ({ page }) => {
  // Clear enrollment material before the runner tears down the page or collects failure context.
  if (!page.isClosed()) await page.evaluate(() => { document.body.replaceChildren(); });
});

test('member navigates to Security Center and verifies an authenticator using the keyboard (offline contract)', async ({ page }) => {
  await page.goto('/#/security');
  const link = page.getByRole('link', { name: 'Security Center' });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(link).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Security Center', exact: true })).toBeVisible();
  await expect(page.getByText('Shared execution: Disabled')).toBeVisible();
  await expect(page.getByText('Production execution: Disabled')).toBeVisible();
  await expect(page.getByText('Enterprise SSO: Disabled')).toBeVisible();
  await expect(page.getByText('Untrusted hosted scripts: Disabled')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Manage access and permissions' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Set up authenticator' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByAltText('Authenticator enrollment QR code')).toBeVisible();
  const code = page.getByLabel('Six-digit authenticator code');
  await code.focus();
  await page.keyboard.type('123456');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Verify authenticator' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('MFA verified (AAL2)')).toBeVisible();
  await expect(page.getByLabel('Authenticator setup key')).toHaveCount(0);
  await expect(page.getByAltText('Authenticator enrollment QR code')).toHaveCount(0);
  await expect(code).toHaveValue('');
  expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain('synthetic-browser-enrollment-only');
});

test('unconfigured providers show unavailable states without a setup or enable action (offline contract)', async ({ page }) => {
  await page.goto('/?unavailable#/security');
  await expect(page.getByText(/No provider connection is configured/)).toBeVisible();
  await expect(page.getByText(/Workspace policy status is unavailable/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up authenticator' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Enable/ })).toHaveCount(0);
  await expect(page.getByText(/not a live deployment health check/)).toBeVisible();
});
