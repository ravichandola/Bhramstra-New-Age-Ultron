import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Data and region: where data is stored, how long it is kept, and deleting the workspace. */
export class DataRegionPage extends ConsoleBasePage {
  readonly label = 'Data and region';

  get deleteSection(): Locator {
    return this.page.getByRole('region', { name: 'Delete this workspace' });
  }
  get confirmInput(): Locator {
    return this.deleteSection.getByRole('textbox');
  }
  get deleteButton(): Locator {
    return this.page.getByRole('button', { name: 'Delete workspace' });
  }
  get keepSection(): Locator {
    return this.page.getByRole('region', { name: 'How long to keep things' });
  }

  /**
   * Types the name and submits. With a name that does not match, the button is aria-disabled, so a person can only
   * submit with Enter; `viaEnter` does that.
   */
  async deleteWorkspace(typed: string, { viaEnter = false } = {}): Promise<void> {
    await this.confirmInput.fill(typed);
    if (viaEnter) await this.confirmInput.press('Enter');
    else await this.deleteButton.click();
  }

  async setKeep(index: number, option: string): Promise<void> {
    await this.keepSection.getByRole('combobox').nth(index).selectOption({ label: option });
    await expect(this.keepSection.getByRole('status')).toContainText('Saved.');
  }
}
