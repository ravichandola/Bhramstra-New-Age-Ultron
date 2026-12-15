import { expect, type Locator } from '@playwright/test';
import { PASSWORD } from '../../support/data';
import { PanelBase } from './PanelBase';

/** The panel's sign-in screen. */
export class LoginScreen extends PanelBase {
  get screen(): Locator {
    return this.id('login-screen');
  }
  get email(): Locator {
    return this.id('login-email');
  }
  get password(): Locator {
    return this.id('login-password');
  }
  get code(): Locator {
    return this.id('login-code');
  }
  get submit(): Locator {
    return this.id('login-submit');
  }
  get error(): Locator {
    return this.id('login-error');
  }

  /** Waits for the sign-in card, skipping the intro if it plays. */
  async ready(): Promise<void> {
    await expect(this.screen).toBeVisible({ timeout: 20_000 });
    const skip = this.id('login-skip');
    if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => undefined);
    await expect(this.email).toBeVisible();
  }

  async signIn(email: string, password = PASSWORD): Promise<void> {
    await this.ready();
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit.click();
  }

  async startCreateAccount(email: string, password = PASSWORD): Promise<void> {
    await this.ready();
    await this.id('login-switch').click();
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit.click();
    await expect(this.code).toBeVisible();
  }

  async enterCode(code: string): Promise<void> {
    await this.code.fill(code);
    await this.submit.click();
  }

  async continueAsGuest(): Promise<void> {
    await this.ready();
    await this.id('login-guest').click();
  }
}
