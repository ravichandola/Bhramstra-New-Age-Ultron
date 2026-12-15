import { expect, type Locator, type Page } from '@playwright/test';
import { PanelBase } from './PanelBase';

/** Scan: quick audit of the open tab, deep scan of a site, and the AI tester. */
export class ScanTab extends PanelBase {
  get startButton(): Locator {
    return this.id('start-scan-btn');
  }
  get activeUrl(): Locator {
    return this.id('quick-active-tab-url');
  }
  get quickMode(): Locator {
    return this.id('scan-mode-quick');
  }
  get deepMode(): Locator {
    return this.id('scan-mode-deep');
  }
  get liveRegion(): Locator {
    return this.id('scan-live-region');
  }
  get aiView(): Locator {
    return this.id('scan-view-ai');
  }

  /** Runs a quick audit of the app page. */
  async quickAudit(app: Page): Promise<void> {
    await app.bringToFront();
    await this.quickMode.click();
    await this.id('refresh-active-tab-btn').click();
    await expect(this.activeUrl).toContainText(new URL(app.url()).pathname);
    await this.startButton.click();
  }

  async clearHistory(): Promise<void> {
    await this.id('scan-clear-all-btn').click();
    await this.confirm();
  }
}
