import { expect, test } from '../fixtures';
import { uniqueEmail } from '../support/data';

test.describe('Admin Console: access and permissions', () => {
  test('@positive the owner invites, changes a role, revokes an invite, and every change is in the activity log', async ({ admin, data }) => {
    const team = await data.team('members', ['tester']);
    const outsider = uniqueEmail('fr-members-pending');
    data.trackEmail(outsider);

    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Access and permissions');
    await expect(admin.members.members).toHaveCount(2);

    await admin.members.invite(outsider, 'Reviewer');
    await admin.members.expectNote(/Invite (sent to|saved for)/);
    await expect(admin.members.pendingInvite(outsider)).toBeVisible();

    await admin.members.changeRole(team.tester.name, 'Reviewer');
    await admin.members.expectNote(`${team.tester.name} is now Reviewer.`);

    await admin.members.revokeInvite(outsider);
    await admin.members.expectNote(`Invite to ${outsider} revoked.`);
    await expect(admin.members.pendingInvite(outsider)).toHaveCount(0);

    await admin.shell.open('Activity log');
    await admin.activity.expectEntry(`Invited ${outsider} as Reviewer`);
    await admin.activity.expectEntry(`Changed ${team.tester.name} from Tester to Reviewer`);
    await admin.activity.expectEntry(`Revoked the invite to ${outsider}`);
  });

  test('@positive an invited account accepts and is listed as a member with its role', async ({ admin, data }) => {
    const team = await data.team('members-join', []);
    const joiner = await data.member(team, 'members-joiner', 'tester');
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Access and permissions');
    await expect(admin.members.member(joiner.name)).toContainText('Tester');
  });

  test('@negative an invite to an address that is not an email is refused', async ({ admin, data }) => {
    const team = await data.team('members-bad', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Access and permissions');
    await admin.members.invite('not-an-email', 'Tester');
    await expect(admin.members.note).toContainText('These are not email addresses: not-an-email');
    await expect(admin.members.invites).toHaveCount(0);
  });

  test('@negative a tester has no access page and cannot invite or change roles through the API', async ({ asAdmin, data }) => {
    const team = await data.team('members-deny', ['tester']);
    const tester = await asAdmin();
    await tester.signIn.signIn(team.tester);
    await tester.shell.expectReady();
    await expect(tester.shell.link('Access and permissions')).toHaveCount(0);

    const invite = await team.tester.client.rpc('invite_members', { p_workspace: team.id, p_emails: [uniqueEmail('fr-x')], p_role: 'tester' });
    expect(invite.error).toBeTruthy();
    const role = await team.tester.client.rpc('set_member_role', { p_workspace: team.id, p_user: team.tester.id, p_role: 'admin' });
    expect(role.error).toBeTruthy();
  });

  test('@negative an admin cannot change the owner', async ({ asAdmin, data }) => {
    const team = await data.team('members-owner', ['admin']);
    const adminConsole = await asAdmin();
    await adminConsole.signIn.signIn(team.admin);
    await adminConsole.shell.open('Access and permissions');
    await adminConsole.members.member(team.owner.name).click();
    await expect(adminConsole.page.getByRole('button', { name: 'Save access' })).toHaveCount(0);
    const { error } = await team.admin.client.rpc('set_member_role', { p_workspace: team.id, p_user: team.owner.id, p_role: 'tester' });
    expect(error).toBeTruthy();
  });
});
