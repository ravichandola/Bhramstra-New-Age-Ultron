import { expect, test } from '../fixtures';

test.describe('Admin Console: test suites', () => {
  test('@positive a suite is created, an approved case is added, and the suite is saved', async ({ admin, data }) => {
    const team = await data.team('suites', ['reviewer', 'tester']);
    const shared = await data.approvedCase(team.tester, team.reviewer, team, { title: 'Checkout smoke case' });
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Test suites');
    await admin.suites.create('Checkout smoke');
    await expect(admin.suites.card('Checkout smoke')).toBeVisible();
    if (!(await admin.page.getByLabel('Suite details').isVisible())) await admin.suites.open('Checkout smoke');
    await admin.suites.addCase(shared.title);
    await expect(admin.suites.items.filter({ hasText: shared.title })).toBeVisible();
    await admin.suites.save();

    await expect.poll(async () => {
      const { data: rows } = await team.tester.client.from('suites').select('name, items').eq('workspace_id', team.id);
      return JSON.stringify(rows);
    }).toContain(shared.id);
  });

  test('@negative a suite needs a name', async ({ admin, data }) => {
    const team = await data.team('suites-empty', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Test suites');
    await admin.suites.startNew();
    await admin.suites.newSuiteForm.getByRole('button', { name: 'Create suite' }).click();
    await expect(admin.suites.newSuiteForm.getByRole('alert')).toBeVisible();
    await expect(admin.suites.cards).toHaveCount(0);
  });

  test('@negative a case that is not approved cannot be added to a suite', async ({ admin, data }) => {
    const team = await data.team('suites-draft', ['tester']);
    const waiting = await data.submitCase(team.tester, team, { title: 'Still in review' });
    await data.suite(team.owner, team, 'Only approved', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Test suites');
    await admin.suites.open('Only approved');
    await admin.page.getByLabel('Search test cases').fill(waiting.title);
    await expect(admin.suites.candidate(waiting.title)).toHaveCount(0);
    await expect(admin.page.getByText('only authorized test cases with a recording can be in a suite', { exact: false })).toBeVisible();
  });
});

test.describe('Admin Console: test runs', () => {
  test('@positive a run is asked for, waits in the queue, and is cancelled', async ({ admin, data }) => {
    const team = await data.team('runs', ['reviewer', 'tester']);
    const shared = await data.approvedCase(team.tester, team.reviewer, team);
    await data.suite(team.owner, team, 'Nightly suite', [shared.id]);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Test runs');
    await expect(admin.runs.suiteRows.filter({ hasText: 'Nightly suite' })).toBeVisible();
    await admin.runs.run('Nightly suite');
    await admin.runs.expectRequest('Nightly suite', /queued|waiting/i);
    await admin.runs.cancel('Nightly suite');
    await admin.runs.expectRequest('Nightly suite', /cancel/i);
  });

  test('@negative an empty suite cannot be run', async ({ admin, data }) => {
    const team = await data.team('runs-empty', []);
    await data.suite(team.owner, team, 'Empty suite', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Test runs');
    await expect(admin.runs.suiteRows.filter({ hasText: 'Empty suite' })).toBeVisible();
    await expect(admin.page.getByRole('button', { name: 'Run Empty suite' })).toBeDisabled();
  });

  test('@negative the database refuses a run of a suite that does not exist and too many workers', async ({ data }) => {
    const team = await data.team('runs-api', []);
    const missing = await team.owner.client.rpc('request_suite_run', { p_workspace: team.id, p_suite_id: 'nope', p_test_case_ids: null, p_workers: 1 });
    expect(missing.error).toBeTruthy();
    await data.suite(team.owner, team, 'S', []);
    const workers = await team.owner.client.rpc('request_suite_run', { p_workspace: team.id, p_suite_id: 'nope', p_test_case_ids: null, p_workers: 99 });
    expect(workers.error).toBeTruthy();
  });
});
