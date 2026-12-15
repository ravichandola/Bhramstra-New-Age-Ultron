import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Base of every Admin Console page object: the page heading, the notes pages show after an action, and the confirm
 * dialog (web/src/shared/feedback.tsx). Page objects expose what a person does and sees, never raw selectors.
 */
export abstract class ConsoleBasePage {
  constructor(readonly page: Page) {}

  /** The sidebar label, used by ConsoleShell to open this page. */
  abstract readonly label: string;

  heading(name: string | RegExp = this.label): Locator {
    return this.page.getByRole('heading', { level: 1, name });
  }

  async expectLoaded(): Promise<void> {
    await expect(this.heading()).toBeVisible();
  }

  /** The newest alert (errors) on the page. */
  get alert(): Locator {
    return this.page.getByRole('alert').last();
  }

  /** The newest status note (success) on the page. */
  get status(): Locator {
    return this.page.getByRole('status').last();
  }

  get dialog(): Locator {
    return this.page.getByRole('alertdialog').or(this.page.getByRole('dialog'));
  }

  /** Answers the confirm dialog with its confirm button. */
  async confirm(button: string | RegExp): Promise<void> {
    await this.dialog.getByRole('button', { name: button }).click();
    await expect(this.dialog).toBeHidden();
  }

  /** Dismisses the confirm dialog with Cancel. */
  async cancelDialog(): Promise<void> {
    await this.dialog.getByRole('button', { name: /cancel|no/i }).first().click();
    await expect(this.dialog).toBeHidden();
  }
}
