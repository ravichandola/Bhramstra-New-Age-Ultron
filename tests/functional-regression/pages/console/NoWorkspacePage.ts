import { expect, type Locator, type Page } from '@playwright/test';

/** Shown to a signed-in account that manages no workspace. */
export class NoWorkspacePage {
  readonly heading: Locator;

  constructor(readonly page: Page) {
    this.heading = page.getByRole('heading', { name: 'No workspace to manage' });
  }

  async expectShown(): Promise<void> {
    await expect(this.heading).toBeVisible({ timeout: 30_000 });
  }
}
