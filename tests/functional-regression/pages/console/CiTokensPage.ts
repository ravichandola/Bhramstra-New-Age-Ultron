import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** CI tokens: tokens that let a CI job read suites and report runs. */
export class CiTokensPage extends ConsoleBasePage {
  readonly label = 'CI tokens';

  get rows(): Locator {
    return this.page.getByTestId('ci-row');
  }
  row(name: string): Locator {
    return this.rows.filter({ hasText: name });
  }
  get createButton(): Locator {
    return this.page.getByRole('form', { name: 'Create a CI token' }).getByRole('button', { name: 'Create token' });
  }
  get nameInput(): Locator {
    return this.page.getByLabel('Token name');
  }
  get freshToken(): Locator {
    return this.page.getByRole('textbox', { name: 'New CI token' });
  }

  async startNew(): Promise<void> {
    await this.page.getByRole('button', { name: 'New token' }).click();
  }

  /** Creates a token and returns its secret, shown once. */
  async create(name: string): Promise<string> {
    await this.startNew();
    await this.nameInput.fill(name);
    await this.createButton.click();
    await expect(this.freshToken).toBeVisible();
    const token = await this.freshToken.inputValue();
    await this.page.getByRole('button', { name: 'Copy token' }).click().catch(() => undefined);
    await this.page.getByRole('button', { name: 'Done' }).click();
    const close = this.dialog.getByRole('button', { name: 'Close anyway' });
    if (await close.isVisible().catch(() => false)) await close.click();
    return token;
  }

  async revoke(name: string): Promise<void> {
    await this.row(name).getByRole('button', { name: 'Revoke' }).click();
    await this.confirm('Revoke token');
  }
}
