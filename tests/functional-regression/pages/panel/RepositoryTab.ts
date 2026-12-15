import { expect, type Locator } from '@playwright/test';
import { PanelBase } from './PanelBase';

export type RepositoryView = 'manual' | 'automation' | 'elements' | 'blocks';

/** Repository: manual and automation suites, elements and blocks. */
export class RepositoryTab extends PanelBase {
  get count(): Locator {
    return this.id('repo-count');
  }
  get waiting(): Locator {
    return this.id('repo-waiting');
  }
  view(view: RepositoryView): Locator {
    return this.id(`repo-tab-${view}`);
  }

  async open(view: RepositoryView): Promise<void> {
    await this.view(view).click();
    await expect(this.view(view)).toHaveAttribute('aria-selected', 'true');
  }

  get manualEmpty(): Locator {
    return this.id('manual-empty');
  }

  async newManualSuite(name: string): Promise<void> {
    await this.id('manual-suite-new').click();
    const input = this.panel.getByRole('textbox').last();
    await input.fill(name);
    await input.press('Enter');
  }
}
