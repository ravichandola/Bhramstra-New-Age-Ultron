import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, createAccount, rpcOk, uniqueEmail, type Account } from '../e2e-backend/support';
import { LABEL, VISUAL_ADMIN_URL, stabilise } from './support';

/**
 * Screenshots of the Admin Console's main pages against the local Supabase: sign-in, then an owner's workspace
 * with one member and one pending invite. Account names and times are made stable by stabilise(); avatars are masked.
 */

interface InviteRow {
  id: string;
}

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 900 } });

let page: Page;
let owner: Account;

async function shot(name: string): Promise<void> {
  await stabilise(page);
  await expect(page).toHaveScreenshot(name, { fullPage: true, mask: [page.locator('.avatar')] });
}

test('sign-in page', async ({ browser }) => {
  page = await browser.newPage();
  await page.goto(VISUAL_ADMIN_URL);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await shot('admin-sign-in.png');
});

test('overview', async () => {
  owner = await createAccount(`${LABEL}-owner`);
  const member = await createAccount(`${LABEL}-member`);
  const workspaceId = await rpcOk<string>(owner.client, 'create_workspace', { p_name: 'Visual review' });
  const [inv] = await rpcOk<InviteRow[]>(owner.client, 'invite_members', { p_workspace: workspaceId, p_emails: [member.email], p_role: 'tester' });
  await rpcOk(member.client, 'accept_invite', { p_invite: inv!.id });
  await rpcOk(owner.client, 'invite_members', { p_workspace: workspaceId, p_emails: [uniqueEmail(`${LABEL}-pending`)], p_role: 'reviewer' });

  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Pages' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Visual review', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Recent activity' }).locator('.line-item')).toHaveCount(4);
  await expect(page.getByTestId('waiting-count')).toHaveText('0');
  await expect(page.getByTestId('runs-count')).toHaveText('0');
  await shot('admin-overview.png');
});

test('members', async () => {
  await page.getByRole('link', { name: 'Members and invites' }).click();
  await expect(page.getByTestId('member-row')).toHaveCount(2);
  await expect(page.getByRole('row').filter({ hasText: `${LABEL}-pending` })).toBeVisible();
  await shot('admin-members.png');
});

test('sign-in and review rules', async () => {
  await page.getByRole('link', { name: 'Sign-in and review rules' }).click();
  await expect(page.getByRole('switch', { name: 'Let people approve their own test cases' })).toBeVisible();
  await shot('admin-rules.png');
});

test('activity log', async () => {
  await page.getByRole('link', { name: 'Activity log' }).click();
  await expect(page.getByTestId('log-row')).toHaveCount(4);
  await shot('admin-activity.png');
});
