import { expect, test } from '../fixtures';

test.describe('Admin Console: test cases and review', () => {
  test('@positive submitted cases are listed, searched by title and step, filtered by status, and opened', async ({ admin, data }) => {
    const team = await data.team('cases', ['reviewer', 'tester']);
    const pay = await data.submitCase(team.tester, team, { title: 'Pay with a saved card', steps: [{ action: 'Click Pay', expected: 'Receipt shows' }] });
    const login = await data.approvedCase(team.tester, team.reviewer, team, { title: 'Sign in with email', steps: [{ action: 'Type the password', expected: 'Home opens' }] });

    await admin.signIn.signIn(team.reviewer);
    await admin.shell.open('Test cases');
    await expect(admin.testCases.row(pay.id)).toBeVisible();
    await expect(admin.testCases.row(login.id)).toBeVisible();

    await admin.testCases.search('saved card');
    await expect(admin.testCases.rows).toHaveCount(1);
    await admin.testCases.search('Type the password');
    await expect(admin.testCases.row(login.id)).toBeVisible();
    await expect(admin.page.getByTestId('case-step-match')).toContainText('Type the password');

    await admin.testCases.search('');
    await admin.testCases.filter('approved');
    await expect(admin.testCases.rows).toHaveCount(1);
    await admin.testCases.filter('submitted');
    await expect(admin.testCases.row(pay.id)).toBeVisible();

    await admin.testCases.open(pay.id, pay.title);
    await expect(admin.testCase.steps).toContainText('Click Pay');
  });

  test('@positive a reviewer approves a case in the console and the database agrees', async ({ admin, data }) => {
    const team = await data.team('cases-approve', ['reviewer', 'tester']);
    const shared = await data.submitCase(team.tester, team);
    await admin.signIn.signIn(team.reviewer);
    await admin.shell.open('Test cases');
    await admin.testCases.open(shared.id, shared.title);
    await admin.testCase.approve();
    await expect(admin.page.getByText(/Approved|Authorized/i).first()).toBeVisible();
    const { data: row } = await team.tester.client.from('test_cases').select('status').eq('workspace_id', team.id).eq('id', shared.id).single();
    expect(row?.status).toBe('approved');
  });

  test('@positive bulk approve approves every waiting case after the reviewer confirms they checked them', async ({ admin, data }) => {
    const team = await data.team('cases-bulk', ['reviewer', 'tester']);
    const a = await data.submitCase(team.tester, team, { title: 'Bulk A' });
    const b = await data.submitCase(team.tester, team, { title: 'Bulk B' });
    await admin.signIn.signIn(team.reviewer);
    await admin.shell.open('Test cases');
    await admin.testCases.bulkApproveAll();
    await expect(admin.page.getByTestId('bulk-approve-result')).toContainText('2');
    for (const id of [a.id, b.id]) {
      const { data: row } = await team.tester.client.from('test_cases').select('status').eq('workspace_id', team.id).eq('id', id).single();
      expect(row?.status).toBe('approved');
    }
  });

  test('@negative rejecting needs a comment, and a rejected case is not approved', async ({ admin, data }) => {
    const team = await data.team('cases-reject', ['reviewer', 'tester']);
    const shared = await data.submitCase(team.tester, team);
    await admin.signIn.signIn(team.reviewer);
    await admin.shell.open('Test cases');
    await admin.testCases.open(shared.id, shared.title);
    await admin.testCase.reject('');
    await expect(admin.page.getByRole('alert').first()).toBeVisible();
    await admin.testCase.reject('This duplicates the checkout case.');
    await expect(admin.page.getByText(/Rejected/i).first()).toBeVisible();
    await admin.shell.open('Test cases');
    await admin.testCases.filter('rejected');
    await expect(admin.testCases.row(shared.id)).toBeVisible();
  });

  test('@negative a search that matches nothing says so', async ({ admin, data }) => {
    const team = await data.team('cases-nomatch', ['tester']);
    await data.submitCase(team.tester, team);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Test cases');
    await admin.testCases.search('zzz-nothing-like-this');
    await expect(admin.testCases.noMatch).toBeVisible();
  });

  test('@negative an empty workspace shows the empty state, and an unknown case link shows "missing"', async ({ admin, data }) => {
    const team = await data.team('cases-empty', []);
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Test cases');
    await expect(admin.testCases.empty).toBeVisible();
    await admin.page.goto(`/#/case/${team.id}/does-not-exist`);
    await expect(admin.testCase.missing).toBeVisible();
  });

  test('@negative a tester cannot review, and a case without steps is refused', async ({ data }) => {
    const team = await data.team('cases-deny', ['tester', 'reviewer']);
    const shared = await data.submitCase(team.reviewer, team);
    const review = await team.tester.client.rpc('review_test_case', { p_workspace: team.id, p_id: shared.id, p_decision: 'approve' });
    expect(review.error).toBeTruthy();
    const empty = await team.tester.client.rpc('submit_test_case', { p_workspace: team.id, p_case: { id: 'fr-empty', title: 'No steps', steps: [] } });
    expect(empty.error?.message).toContain('Keep at least one step');
    const untitled = await team.tester.client.rpc('submit_test_case', { p_workspace: team.id, p_case: { id: 'fr-untitled', title: ' ', steps: [{ id: 's1', step: 1, action: 'a', expected: 'b' }] } });
    expect(untitled.error?.message).toContain('Write a summary');
  });
});
