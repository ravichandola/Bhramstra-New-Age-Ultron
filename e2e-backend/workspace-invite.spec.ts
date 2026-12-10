import { expect, test } from '@playwright/test';
import { closeMenu, createAccount, launchExtension, openAccountMenu, openPanel, rpcOk, signInInPanel } from './support';

interface WorkspaceRow {
  id: string;
  name: string;
  role: string;
  member_count: number;
}

test('owner creates a team workspace, invites a second account, which sees the dot, joins, and both share it', async () => {
  const owner = await createAccount('owner');
  const tester = await createAccount('tester');

  const a = await launchExtension();
  const b = await launchExtension();
  try {
    const ownerPanel = await openPanel(a.context, a.extensionId);
    const testerPanel = await openPanel(b.context, b.extensionId);
    await signInInPanel(ownerPanel, owner.email);
    await signInInPanel(testerPanel, tester.email);

    // Owner: Create a team workspace from the account menu.
    await openAccountMenu(ownerPanel);
    await ownerPanel.getByTestId('workspace-create').click();
    await openAccountMenu(ownerPanel);
    const ownerItem = ownerPanel.getByTestId('workspace-item');
    await expect(ownerItem).toHaveCount(1);
    await expect(ownerItem).toContainText(`${owner.name}'s team`);
    await expect(ownerItem).toContainText('Owner');
    await closeMenu(ownerPanel);

    const [workspace] = await rpcOk<WorkspaceRow[]>(owner.client, 'my_workspaces');
    expect(workspace?.name).toBe(`${owner.name}'s team`);

    // Owner invites the tester (the Admin Console spec covers the invite form; here the same function it calls).
    await rpcOk(owner.client, 'invite_members', { p_workspace: workspace!.id, p_emails: [tester.email], p_role: 'tester' });

    // Tester: the invite shows as a dot on the avatar once the panel fetches again (on open).
    await expect(testerPanel.getByTestId('header-invite-dot')).toHaveCount(0);
    await testerPanel.reload();
    await expect(testerPanel.getByTestId('header-invite-dot')).toBeVisible({ timeout: 20_000 });
    await openAccountMenu(testerPanel);
    await expect(testerPanel.getByTestId('invite-join')).toContainText(`Join ${owner.name}'s team`);
    await testerPanel.getByTestId('invite-join').click();

    await openAccountMenu(testerPanel);
    const testerItem = testerPanel.getByTestId('workspace-item');
    await expect(testerItem).toHaveCount(1);
    await expect(testerItem).toContainText(`${owner.name}'s team`);
    await expect(testerItem).toContainText('Tester');
    await expect(testerPanel.getByTestId('invite-join')).toHaveCount(0);
    await closeMenu(testerPanel);
    await expect(testerPanel.getByTestId('header-invite-dot')).toHaveCount(0);

    // Both accounts see the same workspace, now with two members.
    const [ownerView] = await rpcOk<WorkspaceRow[]>(owner.client, 'my_workspaces');
    const [testerView] = await rpcOk<WorkspaceRow[]>(tester.client, 'my_workspaces');
    expect(testerView?.id).toBe(workspace!.id);
    expect(ownerView?.member_count).toBe(2);
    expect(testerView?.member_count).toBe(2);

    // And the owner's panel still lists it after reopening.
    await ownerPanel.reload();
    await openAccountMenu(ownerPanel);
    await expect(ownerPanel.getByTestId('workspace-item')).toContainText(`${owner.name}'s team`);
  } finally {
    await Promise.all([a.context.close(), b.context.close()]);
  }
});
