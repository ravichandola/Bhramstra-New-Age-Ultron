import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Feature ids from src/shared/featureCatalog.ts. */
export type FeatureId = 'record' | 'review' | 'repository' | 'export' | 'scan' | 'aiTester' | 'metrics' | 'runs' | 'reports' | 'connectors' | 'bulkAuthorize';

/** Features: switch features on or off per person. */
export class FeaturesPage extends ConsoleBasePage {
  readonly label = 'Features';

  get person(): Locator {
    return this.page.getByTestId('feature-person');
  }
  feature(id: FeatureId): Locator {
    return this.page.getByTestId(`feature-${id}`);
  }
  switchOf(id: FeatureId): Locator {
    return this.feature(id).getByRole('switch');
  }

  async choosePerson(name: string): Promise<void> {
    const value = await this.person.locator('option', { hasText: name }).getAttribute('value');
    await this.person.selectOption(value ?? '');
  }

  async setFeature(id: FeatureId, on: boolean): Promise<void> {
    const toggle = this.switchOf(id);
    if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', String(on));
  }

  async expectFeature(id: FeatureId, on: boolean): Promise<void> {
    await expect(this.switchOf(id)).toHaveAttribute('aria-checked', String(on));
  }
}
