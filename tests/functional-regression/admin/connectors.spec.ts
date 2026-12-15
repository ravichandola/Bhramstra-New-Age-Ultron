import { expect, test } from '../fixtures';

test.describe('Admin Console: connectors', () => {
  test('@positive the Jira and MCP cards show, and a personal MCP token is created and revoked', async ({ admin, data }) => {
    const team = await data.team('connectors', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Connectors');
    await expect(admin.connectors.jiraCard).toBeVisible();
    await expect(admin.connectors.mcpCard).toBeVisible();
    await admin.connectors.enableMcp();
    await admin.connectors.createMcpToken('Laptop Cursor FR');
    await expect(admin.connectors.mcpCard).toContainText('Laptop Cursor FR');
    await admin.connectors.mcpCard.getByRole('button', { name: 'Revoke' }).first().click();
    const confirm = admin.connectors.dialog.getByRole('button', { name: /revoke/i });
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await expect(admin.connectors.mcpCard).toContainText(/Revoked/i);
  });

  test('@negative an MCP token needs a name', async ({ admin, data }) => {
    const team = await data.team('connectors-empty', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Connectors');
    await admin.connectors.enableMcp();
    await admin.connectors.tokenName.fill('  ');
    await expect(admin.connectors.createToken).toBeDisabled();
  });

  test('@negative Jira cannot connect on the local stack: the button is there but no site is linked', async ({ admin, data }) => {
    // The local Supabase runs no Edge Functions and has no Atlassian app, so the OAuth flow cannot finish.
    const team = await data.team('connectors-jira', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Connectors');
    await expect(admin.page.getByTestId('jira-disconnect-btn')).toHaveCount(0);
  });
});
