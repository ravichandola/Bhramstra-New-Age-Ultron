import { expect, type Download, type Locator } from '@playwright/test';
import { PanelBase } from './PanelBase';

export type ExportFormat = 'playwright' | 'html' | 'markdown' | 'json' | 'csv';

/** Export: test steps and scripts, scan reports, and deleting all data. */
export class ExportTab extends PanelBase {
  get scriptCard(): Locator {
    return this.id('export-functional-toggle');
  }
  get format(): Locator {
    return this.id('export-format');
  }
  get download(): Locator {
    return this.id('export-download-btn');
  }
  get preview(): Locator {
    return this.id('export-preview');
  }
  get status(): Locator {
    return this.id('export-status');
  }

  async openScripts(): Promise<void> {
    if ((await this.scriptCard.getAttribute('aria-expanded')) !== 'true') await this.scriptCard.click();
    await expect(this.format).toBeVisible();
  }

  async chooseFormat(value: string): Promise<void> {
    await this.format.locator('label', { has: this.panel.locator(`input[value="${value}"]`) }).click();
  }

  async formats(): Promise<string[]> {
    return this.format.locator('input').evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value));
  }

  /** Downloads in the chosen format and returns the download. */
  async downloadFile(): Promise<Download> {
    const [file] = await Promise.all([this.panel.waitForEvent('download'), this.download.click()]);
    return file;
  }

  async deleteAllData(): Promise<void> {
    await this.id('delete-all-btn').click();
    await this.confirm('DELETE');
  }
}
