import { expect, test } from '../fixtures';

/** Team membership across both apps: invites and roles set in the console, seen and used in the extension. */
test.describe('Team: console invites and roles → extension', () => {
  test('@positive an invite sent from the console shows as a dot in the panel, is joined, and the console lists the member', async ({ admin, data, extension }) => {
    const team = await data.team('invite', []);
    const joiner = await data.account('invite-joiner');

    // Owner invites from the console.
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Access and permissions');
    await admin.members.invite(joiner.email, 'Tester');
    await admin.members.expectNote(/Invite (sent to|saved for)/);

    // The invited person loads the extension: a dot on the avatar, then Join.
    const ext = await extension();
    await ext.signedInAs(joiner.email);
    await expect(ext.shell.inviteDot).toBeVisible({ timeout: 30_000 });
    await ext.shell.joinInvite();
    await ext.shell.openMenu();
    await expect(ext.shell.workspaces.filter({ hasText: team.name })).toContainText('Tester');
    await ext.shell.closeMenu();
    await expect(ext.shell.inviteDot).toHaveCount(0);

    // The console lists the new member, and the log has the join.
    await admin.page.reload();
    await admin.shell.open('Access and permissions');
    await expect(admin.members.member(joiner.name)).toContainText('Tester');
    await admin.shell.open('Activity log');
    await admin.activity.expectEntry(`${joiner.name} joined as Tester`);
  });

  test('@negative a revoked invite disappears from the panel and cannot be joined', async ({ admin, data, extension }) => {
    const team = await data.team('invite-revoke', []);
    const joiner = await data.account('invite-revoked');
    const inviteId = await data.invite(team, joiner.email, 'tester');

    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Access and permissions');
    await admin.members.revokeInvite(joiner.email);
    await admin.members.expectNote(`Invite to ${joiner.email} revoked.`);

    const ext = await extension();
    await ext.signedInAs(joiner.email);
    await expect(ext.shell.inviteDot).toHaveCount(0);
    const { error } = await joiner.client.rpc('accept_invite', { p_invite: inviteId });
    expect(error).toBeTruthy();
  });

  test('@positive a role changed in the console is the role the extension shows', async ({ admin, data, extension }) => {
    const team = await data.team('role', ['tester']);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Access and permissions');
    await admin.members.changeRole(team.tester.name, 'Reviewer');
    await admin.members.expectNote(`${team.tester.name} is now Reviewer.`);

    const ext = await extension();
    await ext.signedInAs(team.tester.email);
    await ext.shell.openMenu();
    await expect(ext.shell.workspaces.filter({ hasText: team.name })).toContainText('Reviewer');
  });

  test('@negative a member removed in the console loses the workspace in the extension', async ({ admin, data, extension }) => {
    const team = await data.team('remove', ['tester']);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Access and permissions');
    await admin.members.removeMember(team.tester.name);
    await expect(admin.members.member(team.tester.name)).toHaveCount(0);

    const ext = await extension();
    await ext.signedInAs(team.tester.email);
    await ext.shell.openMenu();
    await expect(ext.shell.workspaces.filter({ hasText: team.name })).toHaveCount(0);
    const { data: cases } = await team.tester.client.from('test_cases').select('id').eq('workspace_id', team.id);
    expect(cases ?? []).toHaveLength(0);
  });
});
