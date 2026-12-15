import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Test runs: ask the team's companions to run a suite; see the runs you asked for and the history. */
export class RunsPage extends ConsoleBasePage {
  readonly label = 'Test runs';

  get suiteRows(): Locator {
    return this.page.getByTestId('suite-row');
  }
  get requests(): Locator {
    return this.page.getByTestId('run-request');
  }
  get history(): Locator {
    return this.page.getByTestId('run-row');
  }

  async run(suiteName: string): Promise<void> {
    await this.page.getByRole('button', { name: `Run ${suiteName}` }).click();
    const setup = this.page.getByTestId('run-setup');
    if (await setup.isVisible().catch(() => false)) {
      await setup.getByRole('button', { name: /^(run|start)/i }).first().click();
    }
  }

  async cancel(suiteName: string): Promise<void> {
    await this.requests.filter({ hasText: suiteName }).getByRole('button', { name: /cancel|stop/i }).click();
  }

  async expectRequest(suiteName: string, status: string | RegExp): Promise<void> {
    await expect(this.requests.filter({ hasText: suiteName }).first()).toContainText(status);
  }
}
