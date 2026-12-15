import { expect, test } from '../fixtures';
import { latestCode } from '../../../e2e-backend/support';
import { uniqueEmail } from '../support/data';

test.describe('Extension: sign-in and account', () => {
  test('@positive an account is created with the emailed code, signs out, and signs in again', async ({ data, extension }) => {
    const ext = await extension();
    const email = uniqueEmail('fr-panel-signup');
    data.trackEmail(email);
    const since = Date.now();
    await ext.login.startCreateAccount(email);
    await ext.login.enterCode(await latestCode(email, since));
    await ext.shell.expectSignedIn();
    // The account made in the panel is deleted after the test like any other.
    await data.adopt(email);

    await ext.shell.signOut();
    await ext.login.ready();
    await ext.login.signIn(email);
    await ext.shell.expectSignedIn();
    await ext.shell.reload();
    await ext.shell.expectSignedIn();
  });

  test('@negative a wrong code and a wrong password are refused with a message', async ({ data, extension }) => {
    const account = await data.account('panel-wrong');
    const ext = await extension();
    await ext.login.signIn(account.email, 'not-the-password');
    await expect(ext.login.error).toHaveText('Email or password is wrong.');
    await expect(ext.shell.avatar).toHaveCount(0);

    // A wrong code is refused. The right code then still works, so the account can be cleaned up.
    await ext.panel.reload();
    const email = uniqueEmail('fr-panel-badcode');
    data.trackEmail(email);
    const since = Date.now();
    await ext.login.startCreateAccount(email);
    await ext.login.enterCode('000000');
    await expect(ext.login.error).toBeVisible();
    await expect(ext.shell.avatar).toHaveCount(0);
    await ext.login.enterCode(await latestCode(email, since));
    await ext.shell.expectSignedIn();
    await data.adopt(email);
  });

  test('@positive the panel works without an account, on this computer only', async ({ extension }) => {
    const ext = await extension();
    await ext.asGuest();
    await expect(ext.shell.tab('overview')).toBeVisible();
    await expect(ext.shell.avatar).toHaveCount(0);
    await ext.shell.openMenu();
    await expect(ext.panel.getByTestId('account-menu-item')).toHaveText('Sign in');
  });

  test('@positive a signed-in account creates a team workspace from the menu', async ({ data, extension }) => {
    const account = await data.account('panel-ws');
    const ext = await extension();
    await ext.signedInAs(account.email);
    await ext.shell.createWorkspace();
    await ext.shell.openMenu();
    await expect(ext.shell.workspaces).toContainText(`${account.name}'s team`);
    await expect(ext.shell.workspaces).toContainText('Owner');
  });
});
