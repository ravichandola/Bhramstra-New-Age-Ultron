import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Overview: the workspace at a glance. */
export class OverviewPage extends ConsoleBasePage {
  readonly label = 'Overview';

  get recent(): Locator {
    return this.page.getByTestId('recent-item');
  }
  get waiting(): Locator {
    return this.page.getByTestId('waiting-row');
  }
  get waitingCount(): Locator {
    return this.page.getByTestId('waiting-count');
  }

  async expectWorkspaceHeading(name: string): Promise<void> {
    await expect(this.page.getByRole('heading', { level: 1, name })).toBeVisible();
  }
}
