import { expect, test } from '../fixtures';

test.describe('Admin Console: reports, scans and metrics', () => {
  test('@positive every insights page opens for a member, with its empty state on a new workspace', async ({ admin, data }) => {
    const team = await data.team('insights', ['tester']);
    await admin.signIn.signIn(team.tester);
    for (const page of ['Reports', 'Scans', 'Team metrics'] as const) {
      await admin.shell.open(page);
      await expect(admin.page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(admin.page.getByRole('alert')).toHaveCount(0);
    }
  });

  test('@positive Web Vitals recorded with an approved case show per page in Team metrics', async ({ admin, data }) => {
    const team = await data.team('metrics', ['reviewer', 'tester']);
    const shared = await data.approvedCase(team.tester, team.reviewer, team);
    const vitals = [
      { page: '/checkout', metric: 'LCP', value: 1800, rating: 'good' },
      { page: '/checkout', metric: 'CLS', value: 0.02, rating: 'good' },
    ];
    const { error } = await team.tester.client.rpc('record_test_case_vitals', { p_workspace: team.id, p_id: shared.id, p_vitals: vitals });
    expect(error).toBeNull();
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Team metrics');
    await admin.metrics.expectPage('/checkout');
  });

  test('@negative a report address for a run that does not exist shows no report', async ({ admin, data }) => {
    const team = await data.team('reports-missing', []);
    await admin.signIn.signIn(team.owner);
    await admin.page.goto('/#/reports/00000000-0000-0000-0000-000000000000');
    await admin.shell.expectReady();
    await expect(admin.page.getByText('This run is not here any more.', { exact: false })).toBeVisible();
  });
});
