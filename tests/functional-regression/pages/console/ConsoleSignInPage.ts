import { expect, type Locator, type Page } from '@playwright/test';
import { PASSWORD, type Account } from '../../support/data';

/** The Admin Console sign-in page. */
export class ConsoleSignInPage {
  readonly email: Locator;
  readonly password: Locator;
  readonly submit: Locator;
  readonly error: Locator;

  constructor(readonly page: Page) {
    this.email = page.getByLabel('Email');
    this.password = page.getByLabel('Password');
    this.submit = page.getByRole('button', { name: 'Sign in', exact: true });
    this.error = page.getByRole('alert');
  }

  async goto(path = '/'): Promise<void> {
    await this.page.goto(path);
    await expect(this.submit).toBeVisible();
  }

  async fill(email: string, password: string): Promise<void> {
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit.click();
  }

  /** Signs in and waits until the console (or the no-workspace screen) is shown. */
  async signIn(account: Account, password = PASSWORD): Promise<void> {
    await this.goto();
    await this.fill(account.email, password);
    await expect(this.submit).toBeHidden({ timeout: 30_000 });
  }

  async expectRefused(message: string | RegExp): Promise<void> {
    await expect(this.error).toContainText(message);
    await expect(this.submit).toBeVisible();
  }
}
