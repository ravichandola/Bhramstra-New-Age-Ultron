import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Test suites: automation suites made of approved test cases. */
export class SuitesPage extends ConsoleBasePage {
  readonly label = 'Test suites';

  get cards(): Locator {
    return this.page.getByTestId('suite-card');
  }
  card(name: string): Locator {
    return this.cards.filter({ hasText: name });
  }
  get items(): Locator {
    return this.page.getByTestId('suite-item');
  }
  get newSuiteForm(): Locator {
    return this.page.getByRole('form', { name: 'New suite' });
  }

  async startNew(): Promise<void> {
    await this.page.getByRole('button', { name: 'New suite' }).first().click();
  }

  async create(name: string): Promise<void> {
    await this.startNew();
    await this.newSuiteForm.getByLabel('New suite name').fill(name);
    await this.newSuiteForm.getByRole('button', { name: 'Create suite' }).click();
  }

  async open(name: string): Promise<void> {
    await this.card(name).click();
    await expect(this.page.getByLabel('Suite details')).toBeVisible();
  }

  /** In the open suite: finds a test case by title, ticks it and adds it (not saved yet). */
  async addCase(title: string): Promise<void> {
    await this.page.getByLabel('Search test cases').fill(title);
    await this.candidate(title).check();
    await this.page.getByRole('button', { name: /^Add (\d+ )?to suite$/ }).click();
  }

  /** A test case that can be added to the open suite. */
  candidate(title: string): Locator {
    return this.page.getByRole('region', { name: 'Add test cases' }).getByRole('checkbox', { name: title });
  }

  async save(): Promise<void> {
    await this.page.getByRole('button', { name: 'Save suite' }).click();
    await expect(this.page.getByText('All changes saved')).toBeVisible();
  }

  async removeItem(title: string): Promise<void> {
    await this.page.getByRole('button', { name: `Remove ${title}` }).click();
  }
}

