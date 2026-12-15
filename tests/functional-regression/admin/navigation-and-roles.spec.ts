import { expect, test } from '../fixtures';
import { ADMIN_ONLY_PAGES, CONSOLE_PAGES, TEAM_PAGES } from '../pages/console';

test.describe('Admin Console: pages by role', () => {
  test('@positive the owner and an admin see every page, and each one opens', async ({ admin, asAdmin, data }) => {
    const team = await data.team('nav', ['admin']);
    await admin.signIn.signIn(team.owner);
    await admin.shell.expectPages(CONSOLE_PAGES);
    for (const label of CONSOLE_PAGES) await admin.shell.open(label);

    const adminConsole = await asAdmin();
    await adminConsole.signIn.signIn(team.admin);
    await adminConsole.shell.expectPages(CONSOLE_PAGES);
  });

  test('@negative a reviewer and a tester see only the team pages, and an admin page by address shows nothing to manage', async ({ admin, asAdmin, data }) => {
    const team = await data.team('nav-team', ['reviewer', 'tester']);
    await admin.signIn.signIn(team.tester);
    await admin.shell.expectPages(TEAM_PAGES);
    for (const label of ADMIN_ONLY_PAGES) await expect(admin.shell.link(label)).toHaveCount(0);
    await admin.shell.openByAddress('Access and permissions');
    await expect(admin.page.getByTestId('member-row')).toHaveCount(0);

    const reviewer = await asAdmin();
    await reviewer.signIn.signIn(team.reviewer);
    await reviewer.shell.expectPages(TEAM_PAGES);
  });

  test('@positive a person in two workspaces switches between them', async ({ admin, data }) => {
    const first = await data.team('nav-ws1', []);
    const second = await data.workspace(first.owner, 'nav-ws2');
    await admin.signIn.signIn(first.owner);
    await admin.shell.switchWorkspace(second.name);
    await admin.shell.switchWorkspace(first.name);
  });

  test('@negative a person outside the workspace reads nothing from it', async ({ data }) => {
    const team = await data.team('nav-outsider', ['tester']);
    await data.submitCase(team.tester, team);
    const outsider = await data.account('nav-outsider-x');
    const { data: cases } = await outsider.client.from('test_cases').select('id').eq('workspace_id', team.id);
    expect(cases ?? []).toHaveLength(0);
    const { data: members } = await outsider.client.from('workspace_members').select('user_id').eq('workspace_id', team.id);
    expect(members ?? []).toHaveLength(0);
  });
});
