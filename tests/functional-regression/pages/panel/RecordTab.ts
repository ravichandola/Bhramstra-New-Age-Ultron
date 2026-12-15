import { expect, type Locator, type Page } from '@playwright/test';
import { PanelBase } from './PanelBase';

/** Record: set up an environment, start, pause, resume and stop a recording, and see the captured steps. */
export class RecordTab extends PanelBase {
  get start(): Locator {
    return this.id('start-recording-btn');
  }
  get pause(): Locator {
    return this.id('pause-btn');
  }
  get resume(): Locator {
    return this.id('resume-btn');
  }
  get stop(): Locator {
    return this.id('stop-btn');
  }
  get timer(): Locator {
    return this.id('live-timer');
  }
  /** Steps captured so far, as the live timeline shows them (the "All steps" list is folded while recording). */
  get actions(): Locator {
    return this.id('action-timeline').getByRole('listitem');
  }
  get noActions(): Locator {
    return this.id('timeline-empty');
  }
  get environment(): Locator {
    return this.id('environment-select');
  }
  get origin(): Locator {
    return this.id('detail-origin');
  }

  /** Adds a custom environment by name and selects it. */
  async addEnvironment(name: string): Promise<void> {
    await this.id('add-environment-btn').click();
    await this.id('custom-environment-input').fill(name);
    await this.id('save-environment-btn').click();
    await expect(this.environment).toContainText(name);
  }

  async trySaveEmptyEnvironment(): Promise<void> {
    await this.id('add-environment-btn').click();
    await this.id('custom-environment-input').fill('   ');
    await this.id('save-environment-btn').click();
  }

  async deleteEnvironment(): Promise<void> {
    await this.id('remove-environment-btn').click();
    await this.confirm();
  }

  /**
   * Starts recording the app page. The app must be the active tab, so it is brought to the front first; the panel
   * records the tab it was opened next to.
   */
  async startOn(app: Page): Promise<void> {
    await app.bringToFront();
    await expect(this.start).toBeEnabled();
    await this.start.click();
    await expect(this.stop).toBeVisible();
  }

  async expectStepCount(count: number): Promise<void> {
    await expect(this.actions).toHaveCount(count, { timeout: 15_000 });
  }

  async expectStep(text: string | RegExp): Promise<void> {
    await expect(this.actions.filter({ hasText: text }).first()).toBeVisible({ timeout: 15_000 });
  }

  async stopRecording(): Promise<void> {
    await this.stop.click();
  }
}
