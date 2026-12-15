import type { Locator, Page } from '@playwright/test';

/** Base of every side panel page object. */
export abstract class PanelBase {
  constructor(readonly panel: Page) {}

  protected id(testId: string): Locator {
    return this.panel.getByTestId(testId);
  }

  /** The transient message above the bottom bar. */
  get toast(): Locator {
    return this.panel.getByTestId('toast');
  }

  /** The panel's confirm dialog (src/features/feedback/ConfirmHost.tsx). */
  get dialog(): Locator {
    return this.id('confirm-dialog');
  }

  /** Accepts the confirm dialog, typing the word it asks for first when there is one (Delete all asks for DELETE). */
  async confirm(typed?: string): Promise<void> {
    if (typed) await this.id('confirm-input').fill(typed);
    await this.id('confirm-accept').click();
  }

  async cancelConfirm(): Promise<void> {
    await this.id('confirm-cancel').click();
  }
}
