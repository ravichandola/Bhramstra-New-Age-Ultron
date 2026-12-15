import { expect, type Locator, type Page } from '@playwright/test';

/** Sidebar labels of the Admin Console pages, in order (web/src/app/pages.ts). */
export const CONSOLE_PAGES = [
  'Overview',
  'Test cases',
  'Test suites',
  'Test runs',
  'Reports',
  'Scans',
  'Team metrics',
  'Access and permissions',
  'Features',
  'Connectors',
  'CI tokens',
  'Sign-in and review rules',
  'Data and region',
  'Activity log',
] as const;
export type ConsolePageLabel = (typeof CONSOLE_PAGES)[number];

/** Pages that manage the workspace: owners and admins only. */
export const ADMIN_ONLY_PAGES: readonly ConsolePageLabel[] = ['Overview', 'Access and permissions', 'Features', 'CI tokens', 'Sign-in and review rules', 'Data and region', 'Activity log'];
/** Pages every member sees. */
export const TEAM_PAGES: readonly ConsolePageLabel[] = CONSOLE_PAGES.filter((p) => !ADMIN_ONLY_PAGES.includes(p));

/** Hash of each page, for opening one by its address. */
export const PAGE_HASH: Record<ConsolePageLabel, string> = {
  Overview: 'overview',
  'Test cases': 'cases',
  'Test suites': 'suites',
  'Test runs': 'runs',
  Reports: 'reports',
  Scans: 'scans',
  'Team metrics': 'metrics',
  'Access and permissions': 'members',
  Features: 'features',
  Connectors: 'connectors',
  'CI tokens': 'ci',
  'Sign-in and review rules': 'rules',
  'Data and region': 'data',
  'Activity log': 'activity',
};

/** The frame around every page: sidebar, workspace switcher, sign out. */
export class ConsoleShell {
  readonly sidebar: Locator;
  readonly workspacePicker: Locator;
  readonly signOutButton: Locator;

  constructor(readonly page: Page) {
    this.sidebar = page.getByRole('navigation', { name: 'Pages' });
    this.workspacePicker = page.getByRole('combobox', { name: 'Workspace' });
    this.signOutButton = page.getByRole('button', { name: 'Sign out' });
  }

  link(label: ConsolePageLabel): Locator {
    return this.sidebar.getByRole('link', { name: label, exact: true });
  }

  async expectReady(): Promise<void> {
    await expect(this.sidebar).toBeVisible({ timeout: 30_000 });
  }

  async open(label: ConsolePageLabel): Promise<void> {
    await this.link(label).click();
    await expect(this.link(label)).toHaveAttribute('aria-current', 'page');
  }

  /** Opens a page by typing its address, as a bookmark or shared link would. */
  async openByAddress(label: ConsolePageLabel): Promise<void> {
    await this.page.goto(`/#/${PAGE_HASH[label]}`);
  }

  async visiblePages(): Promise<string[]> {
    return (await this.sidebar.getByRole('link').allTextContents()).map((t) => t.trim());
  }

  async expectPages(expected: readonly string[]): Promise<void> {
    await expect.poll(() => this.visiblePages()).toEqual([...expected]);
  }

  async expectWorkspace(name: string): Promise<void> {
    await expect(this.workspacePicker.locator('option:checked')).toContainText(name);
  }

  async switchWorkspace(name: string): Promise<void> {
    const option = this.workspacePicker.locator('option', { hasText: name });
    await this.workspacePicker.selectOption(await option.getAttribute('value') ?? '');
    await this.expectWorkspace(name);
  }

  async signOut(): Promise<void> {
    await this.signOutButton.click();
    await this.page.getByRole('alertdialog').getByRole('button', { name: 'Yes, sign out' }).click();
    await expect(this.page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  }
}
