import { expect, test } from '../fixtures';

/**
 * The main journey across both apps: a tester records in the extension and submits to the workspace; a reviewer
 * decides in the Admin Console; the tester sees the decision in the extension.
 */
test.describe('Record in the extension → review in the console', () => {
  test('@positive a recorded journey is submitted, approved in the console, and shows as authorized in the panel', async ({ admin, data, extension, testApp }) => {
    const team = await data.team('journey', ['reviewer', 'tester']);
    const title = `Add a mug to the cart ${Date.now()}`;

    // Tester: record a journey on the shop.
    const ext = await extension();
    await ext.signedInAs(team.tester.email);
    await ext.shell.chooseWorkspace(team.name);
    await ext.shell.closeMenu().catch(() => undefined);
    const app = await ext.openApp(testApp.url('/products'));
    await ext.record.addEnvironment('Test shop');
    await ext.record.startOn(app);
    await app.getByRole('button', { name: 'Add to cart' }).first().click();
    await expect(app.getByText('Cart: 1')).toBeVisible();
    await ext.record.expectStep(/Add to cart/);
    await ext.record.stopRecording();

    // Review the draft, name it, make the expected result specific, and submit to the workspace.
    await ext.shell.open('review');
    await ext.review.setSummary(title);
    await ext.review.editStep(1, { expected: 'Cart shows 1 item' });
    await ext.review.submit('FR Tester');
    await ext.review.expectStatus(/In review|Submitted/i);

    // Reviewer in the console: the case waits for review, with its steps, and is approved.
    await admin.signIn.signIn(team.reviewer);
    await admin.shell.open('Test cases');
    await admin.testCases.search(title);
    const row = admin.testCases.rows.filter({ hasText: title });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(/In review/i);
    await row.getByRole('link', { name: title }).click();
    await expect(admin.testCase.steps).toContainText('Cart shows 1 item');
    await admin.testCase.approve();
    await expect(admin.page.getByText(/Approved|Authorized/i).first()).toBeVisible();

    // The console list and the extension both show it approved.
    await admin.shell.open('Test cases');
    await admin.testCases.filter('approved');
    await expect(admin.testCases.rows.filter({ hasText: title })).toHaveCount(1);
    await ext.shell.reload();
    await ext.shell.open('review');
    // Authorized cases leave Review for the Test repository.
    await expect(ext.review.authorizedNote).toBeVisible({ timeout: 30_000 });
    await expect(ext.review.card(title)).toHaveCount(0);
    await ext.shell.open('repository');
    await expect(ext.repository.count).toHaveText('1');
  });

  test('@negative a case sent back with a comment returns to the tester with the comment, and is not approved', async ({ admin, data, extension }) => {
    const team = await data.team('sendback', ['reviewer', 'tester']);
    const shared = await data.submitCase(team.tester, team, { title: `Sign in with a wrong password ${Date.now()}` });

    await admin.signIn.signIn(team.reviewer);
    await admin.shell.open('Test cases');
    await admin.testCases.open(shared.id, shared.title);
    // A send back needs a comment.
    await admin.testCase.sendBack('');
    await expect(admin.testCase.decisionCard.getByRole('alert').or(admin.page.getByRole('alert')).first()).toBeVisible();
    await admin.testCase.sendBack('Step 2 must say which message is shown.');
    await expect.poll(async () => {
      const { data: row } = await team.tester.client.from('test_cases').select('status, review_comment').eq('workspace_id', team.id).eq('id', shared.id).single();
      return row;
    }).toEqual({ status: 'draft', review_comment: 'Step 2 must say which message is shown.' });

    // Not approved in the console.
    await admin.shell.open('Test cases');
    await admin.testCases.filter('approved');
    await expect(admin.testCases.row(shared.id)).toHaveCount(0);

    // The tester sees the comment in the extension.
    const ext = await extension();
    await ext.signedInAs(team.tester.email);
    await ext.shell.chooseWorkspace(team.name);
    await ext.shell.closeMenu().catch(() => undefined);
    await ext.shell.reload();
    await ext.shell.open('review');
    await expect(ext.panel.getByText('Step 2 must say which message is shown.').first()).toBeVisible({ timeout: 30_000 });
  });

  test('@negative an author cannot approve their own case while self-approval is off, and can once it is on', async ({ admin, data }) => {
    const team = await data.team('selfapprove', ['reviewer']);
    const own = await data.submitCase(team.reviewer, team, { title: `Own case ${Date.now()}` });

    await admin.signIn.signIn(team.reviewer);
    await admin.shell.open('Test cases');
    await admin.testCases.open(own.id, own.title);
    const approve = admin.testCase.approveButton;
    if (await approve.isVisible().catch(() => false)) {
      await approve.click();
      await expect(admin.page.getByRole('alert').first()).toBeVisible();
    }
    const { error } = await team.reviewer.client.rpc('review_test_case', { p_workspace: team.id, p_id: own.id, p_decision: 'approve' });
    expect(error?.message).toBeTruthy();

    // The owner switches self-approval on in the console; now the reviewer can approve their own case.
    await data.rules(team, { allow_self_approval: true });
    await data.review(team.reviewer, team, own.id, 'approve');
    await admin.page.reload();
    await expect(admin.page.getByText(/Approved|Authorized/i).first()).toBeVisible();
  });
});
