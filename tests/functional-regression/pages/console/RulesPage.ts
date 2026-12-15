import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Sign-in and review rules. */
export class RulesPage extends ConsoleBasePage {
  readonly label = 'Sign-in and review rules';

  get selfApproval(): Locator {
    return this.page.getByRole('switch', { name: 'Let people approve their own test cases' });
  }
  get attachRecording(): Locator {
    return this.page.getByRole('switch', { name: 'Attach the recording to submitted test cases' });
  }
  get note(): Locator {
    return this.page.getByTestId('rules-note');
  }
  get saveButton(): Locator {
    return this.page.getByRole('button', { name: 'Save changes' });
  }
  get domainInput(): Locator {
    return this.page.getByLabel('Add a domain');
  }

  async toggle(control: Locator, on: boolean): Promise<void> {
    if ((await control.getAttribute('aria-checked')) !== String(on)) await control.click();
    await expect(control).toHaveAttribute('aria-checked', String(on));
  }

  async addDomain(domain: string): Promise<void> {
    await this.domainInput.fill(domain);
    await this.domainInput.press('Enter');
  }

  async save(): Promise<void> {
    await this.saveButton.click();
    await expect(this.note).toBeVisible();
  }

  async expectSaved(): Promise<void> {
    await expect(this.note).toBeVisible();
    await expect(this.note).not.toHaveAttribute('data-tone', 'error');
  }
}
