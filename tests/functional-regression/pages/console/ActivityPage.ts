import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Activity log: every change to the workspace. */
export class ActivityPage extends ConsoleBasePage {
  readonly label = 'Activity log';

  get rows(): Locator {
    return this.page.getByTestId('log-row');
  }

  async expectEntry(text: string | RegExp): Promise<void> {
    await expect(this.rows.filter({ hasText: text }).first()).toBeVisible();
  }
}
