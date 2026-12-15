import { expect, test } from '../fixtures';

test.describe('Admin Console: sign-in and review rules', () => {
  test('@positive self-approval is switched on, saved, kept after reload and read by members', async ({ admin, data }) => {
    const team = await data.team('rules', ['tester']);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Sign-in and review rules');
    await expect(admin.rules.selfApproval).toHaveAttribute('aria-checked', 'false');
    await admin.rules.toggle(admin.rules.selfApproval, true);
    await admin.rules.save();
    await admin.rules.expectSaved();

    await admin.page.reload();
    await admin.shell.expectReady();
    await admin.shell.open('Sign-in and review rules');
    await expect(admin.rules.selfApproval).toHaveAttribute('aria-checked', 'true');

    const { data: row } = await team.tester.client.from('workspace_settings').select('allow_self_approval').eq('workspace_id', team.id).single();
    expect(row?.allow_self_approval).toBe(true);

    await admin.shell.open('Activity log');
    await admin.activity.expectEntry('Changed self-approval');
  });

  test('@positive an allowed sign-in domain is added and saved', async ({ admin, data }) => {
    const team = await data.team('rules-domain', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Sign-in and review rules');
    await admin.rules.addDomain('example.org');
    await expect(admin.page.getByRole('button', { name: 'Remove example.org' })).toBeVisible();
    await admin.rules.save();
    await admin.rules.expectSaved();
  });

  test('@negative leaving with unsaved changes is flagged, and a reload drops them', async ({ admin, data }) => {
    const team = await data.team('rules-unsaved', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Sign-in and review rules');
    await admin.rules.toggle(admin.rules.selfApproval, true);
    await expect(admin.page.getByText('Unsaved changes')).toBeVisible();
    await admin.page.reload();
    await admin.shell.expectReady();
    await admin.shell.open('Sign-in and review rules');
    await expect(admin.rules.selfApproval).toHaveAttribute('aria-checked', 'false');
  });

  test('@negative a tester cannot change the rules', async ({ asAdmin, data }) => {
    const team = await data.team('rules-deny', ['tester']);
    const tester = await asAdmin();
    await tester.signIn.signIn(team.tester);
    await tester.shell.expectReady();
    await expect(tester.shell.link('Sign-in and review rules')).toHaveCount(0);
    const { data: rows } = await team.tester.client.from('workspace_settings').update({ allow_self_approval: true }).eq('workspace_id', team.id).select();
    expect(rows ?? []).toHaveLength(0);
  });
});
