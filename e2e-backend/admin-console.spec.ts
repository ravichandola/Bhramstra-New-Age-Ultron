import { expect, test } from '@playwright/test';
import { ADMIN_URL, PASSWORD, createAccount, rpcOk, uniqueEmail } from './support';

interface InviteRow {
  id: string;
}

test('owner signs in to the Admin Console, invites, changes a role, revokes an invite, saves a rule, and sees it all in the log', async ({ page }) => {
  const owner = await createAccount('admin-owner');
  const member = await createAccount('admin-member');
  const workspaceId = await rpcOk<string>(owner.client, 'create_workspace', { p_name: 'Console E2E' });
  const [inv] = await rpcOk<InviteRow[]>(owner.client, 'invite_members', { p_workspace: workspaceId, p_emails: [member.email], p_role: 'tester' });
  await rpcOk(member.client, 'accept_invite', { p_invite: inv!.id });
  const outsider = uniqueEmail('admin-pending');

  // Sign in with email and password.
  await page.goto(ADMIN_URL);
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Pages' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#ws-pick')).toContainText('Console E2E');

  // Members: invite through the form, change the member's role, revoke the invite.
  await page.getByRole('link', { name: 'Members and invites' }).click();
  await expect(page.getByTestId('member-row')).toHaveCount(2);
  await page.getByLabel('Email addresses').fill(outsider);
  await page.getByLabel('Role', { exact: true }).selectOption('reviewer');
  await page.getByRole('button', { name: 'Send invite' }).click();
  // The invite is saved either way. Local Supabase runs no Edge Functions, so in CI the email step
  // fails and the note says "Invite saved for …"; with emails set up it says "Invite sent to …".
  const escaped = outsider.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await expect(page.getByTestId('members-note')).toContainText(new RegExp(`Invite (sent to|saved for) ${escaped}`));
  const pendingRow = page.getByRole('row').filter({ hasText: outsider });
  await expect(pendingRow).toBeVisible();

  await page.getByLabel(`Role for ${member.name}`).selectOption('reviewer');
  await expect(page.getByTestId('members-note')).toHaveText(`${member.name} is now Reviewer.`);
  await expect(page.getByLabel(`Role for ${member.name}`)).toHaveValue('reviewer');

  await pendingRow.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByTestId('members-note')).toHaveText(`Invite to ${outsider} revoked.`);
  await expect(page.getByRole('row').filter({ hasText: outsider })).toHaveCount(0);

  // Rules: switch on self-approval and save.
  await page.getByRole('link', { name: 'Sign-in and review rules' }).click();
  const selfApproval = page.getByRole('switch', { name: 'Let people approve their own test cases' });
  await expect(selfApproval).toHaveAttribute('aria-checked', 'false');
  await selfApproval.click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByTestId('rules-note')).toBeVisible();
  await expect(page.getByTestId('rules-note')).not.toHaveClass(/error/);
  await expect(selfApproval).toHaveAttribute('aria-checked', 'true');

  // The database agrees, read back through the member's own session.
  const { data: settings } = await member.client.from('workspace_settings').select('allow_self_approval').eq('workspace_id', workspaceId).single();
  expect(settings?.allow_self_approval).toBe(true);

  // Activity log: every change above is there.
  await page.getByRole('link', { name: 'Activity log' }).click();
  const log = page.getByTestId('log-row');
  await expect(log.filter({ hasText: 'Created workspace Console E2E' })).toHaveCount(1);
  await expect(log.filter({ hasText: `${member.name} joined as Tester` })).toHaveCount(1);
  await expect(log.filter({ hasText: `Invited ${outsider} as Reviewer` })).toHaveCount(1);
  await expect(log.filter({ hasText: `Changed ${member.name} from Tester to Reviewer` })).toHaveCount(1);
  await expect(log.filter({ hasText: `Revoked the invite to ${outsider}` })).toHaveCount(1);
  await expect(log.filter({ hasText: 'Changed self-approval' })).toHaveCount(1);
});
