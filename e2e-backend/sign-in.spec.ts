import { expect, test } from '@playwright/test';
import { PASSWORD, latestCode, launchExtension, openAccountMenu, openPanel, readyLogin, signInInPanel, uniqueEmail } from './support';

test('create an account with the emailed code, sign out, and sign in again with the password', async () => {
  const { context, extensionId } = await launchExtension();
  try {
    const email = uniqueEmail('signup');
    const panel = await openPanel(context, extensionId);
    await readyLogin(panel);

    // Create account: email + password, then the 6-digit code from the email (read from local Mailpit).
    await panel.getByTestId('login-switch').click();
    await panel.getByTestId('login-email').fill(email);
    await panel.getByTestId('login-password').fill(PASSWORD);
    const since = Date.now();
    await panel.getByTestId('login-submit').click();
    await expect(panel.getByTestId('login-code')).toBeVisible();

    // A wrong code is refused with a readable message.
    await panel.getByTestId('login-code').fill('000000');
    await panel.getByTestId('login-submit').click();
    await expect(panel.getByTestId('login-error')).toBeVisible();

    await panel.getByTestId('login-code').fill(await latestCode(email, since));
    await panel.getByTestId('login-submit').click();
    await expect(panel.getByTestId('header-avatar')).toBeVisible({ timeout: 20_000 });

    // The account menu shows who is signed in, then signs out.
    await openAccountMenu(panel);
    await expect(panel.getByTestId('account-summary')).toContainText(email);
    await panel.getByTestId('account-menu-item').click();
    await expect(panel.getByTestId('login-screen')).toBeVisible();

    // A wrong password is refused; the right one signs in.
    await readyLogin(panel);
    await panel.getByTestId('login-email').fill(email);
    await panel.getByTestId('login-password').fill('not-the-password');
    await panel.getByTestId('login-submit').click();
    await expect(panel.getByTestId('login-error')).toHaveText('Email or password is wrong.');

    await signInInPanel(panel, email);

    // The session survives reopening the panel.
    await panel.reload();
    await expect(panel.getByTestId('header-avatar')).toBeVisible({ timeout: 20_000 });
  } finally {
    await context.close();
  }
});
