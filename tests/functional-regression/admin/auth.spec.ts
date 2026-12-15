import { expect, test } from '../fixtures';
import { uniqueEmail } from '../support/data';

test.describe('Admin Console: sign-in', () => {
  test('@positive an owner signs in, sees their workspace, and signs out', async ({ admin, data }) => {
    const team = await data.team('auth', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.expectReady();
    await admin.shell.expectWorkspace(team.name);

    await admin.shell.signOut();
    await expect(admin.shell.sidebar).toHaveCount(0);
  });

  test('@positive the session is kept after a reload', async ({ admin, data }) => {
    const team = await data.team('auth-reload', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.expectReady();
    await admin.page.reload();
    await admin.shell.expectReady();
    await admin.shell.expectWorkspace(team.name);
  });

  test('@negative a wrong password is refused and nothing opens', async ({ admin, data }) => {
    const account = await data.account('auth-wrong');
    await admin.signIn.goto();
    await admin.signIn.fill(account.email, 'not-the-password');
    await admin.signIn.expectRefused('That email and password do not match.');
    await expect(admin.shell.sidebar).toHaveCount(0);
  });

  test('@negative an address with no account is refused', async ({ admin }) => {
    await admin.signIn.goto();
    await admin.signIn.fill(uniqueEmail('fr-nobody'), 'correct-horse-42');
    await admin.signIn.expectRefused('That email and password do not match.');
    await expect(admin.shell.sidebar).toHaveCount(0);
  });

  test('@negative empty email and password are refused before anything is sent', async ({ admin }) => {
    await admin.signIn.goto();
    await admin.signIn.submit.click();
    await admin.signIn.expectRefused('Enter your email and password.');
  });

  test('@negative an account with no workspace sees "No workspace to manage" and no admin pages', async ({ admin, data }) => {
    const loner = await data.account('auth-loner');
    await admin.signIn.signIn(loner);
    await admin.noWorkspace.expectShown();
    await expect(admin.shell.link('Access and permissions')).toHaveCount(0);
  });
});
