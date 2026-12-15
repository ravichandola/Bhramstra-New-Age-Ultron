import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

export type RoleLabel = 'Admin' | 'Reviewer' | 'Tester';

/** Access and permissions: members, invites and roles. */
export class MembersPage extends ConsoleBasePage {
  readonly label = 'Access and permissions';

  get members(): Locator {
    return this.page.getByTestId('member-row');
  }
  get invites(): Locator {
    return this.page.getByTestId('invite-card');
  }
  get note(): Locator {
    return this.page.getByTestId('members-note');
  }
  member(name: string): Locator {
    return this.page.getByRole('button', { name: `Manage ${name}` });
  }
  pendingInvite(email: string): Locator {
    return this.page.getByRole('button', { name: `Manage invite to ${email}` });
  }

  async invite(emails: string, role: RoleLabel): Promise<void> {
    await this.page.getByRole('button', { name: 'Invite people' }).click();
    await this.page.getByLabel('Email addresses').fill(emails);
    await this.page.getByRole('radiogroup', { name: 'Role for the invite' }).getByText(role, { exact: true }).click();
    await this.page.getByRole('button', { name: 'Send invite' }).click();
  }

  async changeRole(name: string, role: RoleLabel): Promise<void> {
    await this.member(name).click();
    await this.page.getByRole('radiogroup', { name: `Role for ${name}` }).getByText(role, { exact: true }).click();
    await this.page.getByRole('button', { name: 'Save access' }).click();
  }

  async removeMember(name: string): Promise<void> {
    await this.member(name).click();
    await this.page.getByRole('button', { name: 'Remove', exact: true }).click();
    // The drawer stays open behind the confirm, so answer the alert dialog only.
    await this.page.getByRole('alertdialog').getByRole('button', { name: /remove/i }).click();
  }

  async revokeInvite(email: string): Promise<void> {
    await this.pendingInvite(email).click();
    await this.page.getByRole('button', { name: 'Revoke', exact: true }).click();
    await this.page.getByRole('button', { name: 'Revoke invite' }).click();
  }

  async expectNote(text: string | RegExp): Promise<void> {
    await expect(this.note).toContainText(text);
  }
}
