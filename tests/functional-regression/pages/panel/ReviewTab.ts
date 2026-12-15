import { expect, type Locator } from '@playwright/test';
import { PanelBase } from './PanelBase';

/** Review: the drafted test case, step editing, submitting, authorizing and deleting. */
export class ReviewTab extends PanelBase {
  get cards(): Locator {
    return this.id('tc-card');
  }
  card(title: string | RegExp): Locator {
    return this.cards.filter({ hasText: title });
  }
  get status(): Locator {
    return this.id('tc-status');
  }
  get summary(): Locator {
    return this.panel.getByRole('textbox', { name: 'Summary' });
  }
  get empty(): Locator {
    return this.panel.getByRole('heading', { name: 'No test cases yet' });
  }
  step(n: number): Locator {
    return this.id(`tc-step-${n}`);
  }
  get steps(): Locator {
    return this.panel.locator('[data-testid^="tc-step-"]');
  }

  async openStep(n: number): Promise<void> {
    await this.id(`tc-toggle-${n}`).click();
  }

  async editStep(n: number, fields: { action?: string; expected?: string }): Promise<void> {
    await this.openStep(n);
    const step = this.step(n);
    if (fields.action !== undefined) await step.getByRole('textbox', { name: 'Action' }).fill(fields.action);
    if (fields.expected !== undefined) await step.getByRole('textbox', { name: 'Expected result' }).fill(fields.expected);
  }

  async deleteStep(n: number): Promise<void> {
    await this.openStep(n);
    await this.panel.getByRole('button', { name: `Delete step ${n}` }).click();
  }

  async addStep(): Promise<void> {
    await this.id('tc-add-step').click();
  }

  async setSummary(text: string): Promise<void> {
    await this.summary.fill(text);
  }

  /**
   * Ticks the author's check and submits the case. On this computer the author also types a name; signed in, the
   * name comes from the account and there is no name field.
   */
  async submit(author = 'FR Author'): Promise<void> {
    await this.id('tc-author-checked').check();
    const name = this.id('tc-author');
    if (await name.isVisible()) await name.fill(author);
    await this.id('tc-submit').click();
  }

  get submitButton(): Locator {
    return this.id('tc-submit');
  }

  /** On this computer (no workspace): a different person authorizes the case by name. */
  async authorizeLocally(name: string): Promise<void> {
    await this.panel.getByRole('checkbox', { name: 'I compared the expected results with the spec.' }).check();
    await this.panel.getByRole('textbox', { name: 'Authorized tester name' }).fill(name);
    await this.panel.getByRole('button', { name: 'Authorize', exact: true }).click();
  }

  /** Rejects a case on this computer: the reviewer's name is needed, and a comment saying what to fix. */
  async rejectLocally(name: string, comment: string): Promise<void> {
    await this.panel.getByRole('textbox', { name: 'Authorized tester name' }).fill(name);
    await this.panel.getByRole('textbox', { name: 'Comment' }).fill(comment);
    await this.panel.getByRole('button', { name: 'Reject', exact: true }).click();
  }

  async withdraw(): Promise<void> {
    await this.panel.getByRole('button', { name: 'Withdraw and edit' }).click();
  }

  async deleteCase(): Promise<void> {
    await this.id('tc-delete').click();
    await this.confirm();
  }

  /** Shown once a case is authorized: authorized cases leave Review for the Test repository. */
  get authorizedNote(): Locator {
    return this.id('tc-authorized-note');
  }
  get allAuthorized(): Locator {
    return this.id('tc-all-authorized');
  }

  async expectStatus(text: string | RegExp): Promise<void> {
    await expect(this.status.first()).toContainText(text);
  }
}
