import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** One shared test case: its steps, and the review decision for reviewers. */
export class TestCaseDetailPage extends ConsoleBasePage {
  readonly label = 'Test case';

  get steps(): Locator {
    return this.page.getByTestId('case-steps');
  }
  get decisionCard(): Locator {
    return this.page.getByTestId('review-decision-card');
  }
  get comment(): Locator {
    return this.page.getByTestId('review-comment-input');
  }
  get approveButton(): Locator {
    return this.page.getByTestId('review-approve-btn');
  }
  get sendBackButton(): Locator {
    return this.page.getByTestId('review-send-back-btn');
  }
  get rejectButton(): Locator {
    return this.page.getByTestId('review-reject-btn');
  }
  get missing(): Locator {
    return this.page.getByTestId('case-missing');
  }

  async expectTitle(title: string): Promise<void> {
    await expect(this.page.getByRole('heading', { name: title }).first()).toBeVisible();
  }

  async approve(): Promise<void> {
    await this.approveButton.click();
  }

  async sendBack(comment: string): Promise<void> {
    if (comment) await this.comment.fill(comment);
    await this.sendBackButton.click();
  }

  async reject(comment: string): Promise<void> {
    if (comment) await this.comment.fill(comment);
    await this.rejectButton.click();
  }
}
