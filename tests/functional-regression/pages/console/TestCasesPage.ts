import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

export type CaseStatus = 'all' | 'draft' | 'submitted' | 'approved' | 'rejected';

/** Test cases: the workspace's shared test cases, search, filter and bulk approve. */
export class TestCasesPage extends ConsoleBasePage {
  readonly label = 'Test cases';

  get list(): Locator {
    return this.page.getByTestId('cases-list');
  }
  get empty(): Locator {
    return this.page.getByTestId('cases-empty');
  }
  get noMatch(): Locator {
    return this.page.getByTestId('cases-no-match');
  }
  row(id: string): Locator {
    return this.page.getByTestId(`case-row-${id}`);
  }
  get rows(): Locator {
    return this.page.locator('[data-testid^="case-row-"]');
  }

  async search(text: string): Promise<void> {
    await this.page.getByTestId('cases-search').fill(text);
  }

  async filter(status: CaseStatus): Promise<void> {
    await this.page.getByTestId('cases-status-filter').selectOption(status);
  }

  async open(id: string, title: string): Promise<void> {
    await this.row(id).getByRole('link', { name: title }).click();
  }

  // Bulk approve
  get bulkOpen(): Locator {
    return this.page.getByTestId('bulk-approve-open');
  }
  get bulkPanel(): Locator {
    return this.page.getByTestId('bulk-approve');
  }
  get bulkCases(): Locator {
    return this.page.getByTestId('bulk-approve-case');
  }

  async bulkApproveAll(): Promise<void> {
    await this.bulkOpen.click();
    await expect(this.bulkPanel).toBeVisible();
    await this.page.getByTestId('bulk-approve-checked').check();
    await this.page.getByTestId('bulk-approve-run').click();
    await expect(this.page.getByTestId('bulk-approve-result')).toBeVisible();
  }
}
