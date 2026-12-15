import { expect, test } from '../fixtures';
import type { FeatureId } from '../pages/console';

const ALL: FeatureId[] = ['record', 'review', 'repository', 'export', 'scan', 'aiTester', 'metrics', 'runs', 'reports', 'connectors', 'bulkAuthorize'];

test.describe('Admin Console: features per person', () => {
  test('@positive every feature is listed and on by default, and a switch is saved and logged', async ({ admin, data }) => {
    const team = await data.team('features', ['tester']);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Features');
    await admin.features.choosePerson(team.tester.name);
    for (const id of ALL) await admin.features.expectFeature(id, true);

    await admin.features.setFeature('metrics', false);
    await admin.page.reload();
    await admin.shell.expectReady();
    await admin.features.choosePerson(team.tester.name);
    await admin.features.expectFeature('metrics', false);

    const { data: off } = await team.tester.client.rpc('my_features', { p_workspace: team.id });
    expect(JSON.stringify(off)).toContain('metrics');

    await admin.shell.open('Activity log');
    await expect(admin.activity.rows.first()).toBeVisible();
  });

  test('@positive a page switched off for a person disappears from their console', async ({ admin, asAdmin, data }) => {
    const team = await data.team('features-page', ['tester']);
    await data.setFeature(team.owner, team, team.tester, 'metrics', false);
    const tester = await asAdmin();
    await tester.signIn.signIn(team.tester);
    await tester.shell.expectReady();
    await expect(tester.shell.link('Team metrics')).toHaveCount(0);
    await expect(tester.shell.link('Test cases')).toBeVisible();
    await admin.signIn.signIn(team.owner);
    await expect(admin.shell.link('Team metrics')).toBeVisible();
  });

  test("@negative only the owner can change the owner's features", async ({ asAdmin, data }) => {
    const team = await data.team('features-owner', ['admin']);
    const adminConsole = await asAdmin();
    await adminConsole.signIn.signIn(team.admin);
    await adminConsole.shell.open('Features');
    await adminConsole.features.choosePerson(team.owner.name);
    await expect(adminConsole.features.switchOf('scan')).toBeDisabled();
    const { error } = await team.admin.client.rpc('set_feature', { p_workspace: team.id, p_user: team.owner.id, p_feature: 'scan', p_enabled: false });
    expect(error).toBeTruthy();
  });

  test('@negative an unknown feature id is refused by the database', async ({ data }) => {
    const team = await data.team('features-unknown', ['tester']);
    const { error } = await team.owner.client.rpc('set_feature', { p_workspace: team.id, p_user: team.tester.id, p_feature: 'teleport', p_enabled: false });
    expect(error?.message).toContain('"teleport" is not a feature');
    const { data: off } = await team.tester.client.rpc('my_features', { p_workspace: team.id });
    expect(off).toEqual([]);
  });
});
