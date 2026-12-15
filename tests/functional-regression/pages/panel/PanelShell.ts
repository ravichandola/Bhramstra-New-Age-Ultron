import { expect, type Locator } from '@playwright/test';
import { PanelBase } from './PanelBase';

export type PanelTab = 'overview' | 'review' | 'export' | 'repository' | 'scan' | 'metrics';
export const ALL_TABS: readonly PanelTab[] = ['overview', 'review', 'export', 'repository', 'scan', 'metrics'];

/** Header, account menu and bottom tabs around every panel screen. */
export class PanelShell extends PanelBase {
  get root(): Locator {
    return this.id('bhramastra-panel');
  }
  get avatar(): Locator {
    return this.id('header-avatar');
  }
  get inviteDot(): Locator {
    return this.id('header-invite-dot');
  }
  get status(): Locator {
    return this.id('status-pill');
  }
  get themeToggle(): Locator {
    return this.id('theme-toggle');
  }
  tab(tab: PanelTab): Locator {
    return this.id(`tab-${tab}`);
  }

  async expectReady(): Promise<void> {
    await expect(this.root).toBeVisible({ timeout: 20_000 });
  }

  async expectSignedIn(): Promise<void> {
    await expect(this.avatar).toBeVisible({ timeout: 30_000 });
  }

  async open(tab: PanelTab): Promise<void> {
    await this.tab(tab).click();
    await expect(this.tab(tab)).toHaveAttribute('aria-selected', 'true');
  }

  async visibleTabs(): Promise<PanelTab[]> {
    const shown: PanelTab[] = [];
    for (const tab of ALL_TABS) if (await this.tab(tab).isVisible()) shown.push(tab);
    return shown;
  }

  // Account menu
  get menu(): Locator {
    return this.panel.getByRole('menu', { name: 'More options' });
  }

  async openMenu(): Promise<void> {
    await this.id('header-menu-trigger').click();
    await expect(this.menu).toBeVisible();
  }

  async closeMenu(): Promise<void> {
    await this.panel.keyboard.press('Escape');
    await expect(this.menu).toBeHidden();
  }

  get workspaces(): Locator {
    return this.id('workspace-item');
  }

  async signOut(): Promise<void> {
    await this.openMenu();
    await this.id('account-menu-item').click();
  }

  async createWorkspace(): Promise<void> {
    await this.openMenu();
    await this.id('workspace-create').click();
  }

  async chooseWorkspace(name: string): Promise<void> {
    await this.openMenu();
    await this.workspaces.filter({ hasText: name }).click();
  }

  async joinInvite(): Promise<void> {
    await this.openMenu();
    await this.id('invite-join').click();
  }

  /** Reloads the panel, which fetches the account's workspaces, invites and features again. */
  async reload(): Promise<void> {
    await this.panel.reload();
    await this.expectReady();
  }
}
