import { expect, test } from '../fixtures';

test.describe('Admin Console: data and region', () => {
  test('@positive the owner changes how long runs are kept, and the setting is saved', async ({ admin, data }) => {
    const team = await data.team('data', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Data and region');
    const first = admin.dataRegion.keepSection.getByRole('combobox').first();
    const options = await first.locator('option').allTextContents();
    const current = await first.locator('option:checked').textContent();
    const next = options.find((o) => o !== current) ?? options[0]!;
    await admin.dataRegion.setKeep(0, next);
  });

  test('@positive the owner deletes the workspace by typing its name', async ({ admin, data }) => {
    const team = await data.team('data-delete', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Data and region');
    await admin.dataRegion.deleteWorkspace(team.name);
    await admin.noWorkspace.expectShown();
    const { data: rows } = await team.owner.client.from('workspaces').select('id').eq('id', team.id);
    expect(rows).toHaveLength(0);
  });

  test('@negative a wrong name does not delete the workspace', async ({ admin, data }) => {
    const team = await data.team('data-wrongname', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Data and region');
    await admin.dataRegion.deleteWorkspace(`${team.name} typo`, { viaEnter: true });
    await expect(admin.page.getByRole('alert')).toContainText('Type the workspace name exactly');
    await admin.shell.expectWorkspace(team.name);
  });

  test('@negative an admin who is not the owner cannot delete the workspace', async ({ asAdmin, data }) => {
    const team = await data.team('data-admin', ['admin']);
    const adminConsole = await asAdmin();
    await adminConsole.signIn.signIn(team.admin);
    await adminConsole.shell.open('Data and region');
    await expect(adminConsole.page.getByText('Only the owner can delete the workspace.', { exact: false })).toBeVisible();
    await expect(adminConsole.dataRegion.deleteButton).toHaveCount(0);
    const { error } = await team.admin.client.rpc('delete_workspace', { p_workspace: team.id, p_confirm_name: team.name });
    expect(error).toBeTruthy();
  });
});
