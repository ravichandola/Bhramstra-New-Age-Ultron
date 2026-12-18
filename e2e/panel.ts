import { expect, type Page } from '@playwright/test';

/**
 * Waits for the side panel, going past the sign-in screen when it shows. A build with a backend (a `.env` with
 * Supabase values) asks to sign in first, after an intro that can be skipped; these tests need no account. A build
 * without a backend has no such screen, so the same test passes on both.
 */
export async function waitForPanel(panel: Page): Promise<void> {
  const ready = panel.getByTestId('bhramastra-panel');
  const login = panel.getByTestId('login-screen');
  await ready.or(login).first().waitFor({ timeout: 15_000 });
  if (await login.isVisible()) {
    const skip = panel.getByTestId('login-skip');
    if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => {});
    await panel.getByRole('button', { name: 'Continue without account' }).click({ timeout: 20_000 });
  }
  await expect(ready).toBeVisible();
}
