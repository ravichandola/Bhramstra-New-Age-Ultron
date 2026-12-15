import { expect, test } from '../fixtures';

test.describe('Admin Console: CI tokens', () => {
  test('@positive the owner creates a token, sees it once, and revokes it', async ({ admin, data }) => {
    const team = await data.team('ci', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('CI tokens');
    const token = await admin.ciTokens.create('Nightly regression');
    expect(token.length).toBeGreaterThan(20);
    await expect(admin.ciTokens.row('Nightly regression')).toBeVisible();
    await expect(admin.page.getByText(token)).toHaveCount(0);

    await admin.ciTokens.revoke('Nightly regression');
    await expect(admin.ciTokens.row('Nightly regression')).toContainText(/revoked/i);
    await expect(admin.ciTokens.row('Nightly regression').getByRole('button', { name: 'Revoke' })).toHaveCount(0);

    await admin.shell.open('Activity log');
    await admin.activity.expectEntry(/Nightly regression/);
  });

  test('@negative a token needs a name', async ({ admin, data }) => {
    const team = await data.team('ci-empty', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('CI tokens');
    await admin.ciTokens.startNew();
    await admin.ciTokens.nameInput.fill('   ');
    await expect(admin.ciTokens.createButton).toBeDisabled();
  });

  test('@negative cancelling a revoke keeps the token working', async ({ admin, data }) => {
    const team = await data.team('ci-cancel', []);
    await data.ciToken(team, 'Keep me');
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('CI tokens');
    await admin.ciTokens.row('Keep me').getByRole('button', { name: 'Revoke' }).click();
    await admin.ciTokens.cancelDialog();
    await expect(admin.ciTokens.row('Keep me').getByRole('button', { name: 'Revoke' })).toBeVisible();
  });

  test('@negative a reviewer cannot see or create CI tokens', async ({ asAdmin, data }) => {
    const team = await data.team('ci-deny', ['reviewer']);
    const reviewer = await asAdmin();
    await reviewer.signIn.signIn(team.reviewer);
    await reviewer.shell.expectReady();
    await expect(reviewer.shell.link('CI tokens')).toHaveCount(0);
    const { error } = await team.reviewer.client.rpc('create_ci_token', { p_workspace: team.id, p_name: 'sneaky' });
    expect(error).toBeTruthy();
  });
});
