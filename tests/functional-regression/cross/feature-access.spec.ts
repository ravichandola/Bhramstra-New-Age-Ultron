import { expect, test } from '../fixtures';

/**
 * Feature access, end to end: an admin switches a feature in the Admin Console, the tester loads the extension and
 * the console, and both show (or hide) the feature. Then it is switched back.
 */
test.describe('Feature access: console switch → extension and console', () => {
  test('@positive @negative Scan switched off for a tester is gone from the panel and the console, and back when on', async ({ admin, asAdmin, data, extension }) => {
    const team = await data.team('feat-scan', ['tester']);

    // 1. The owner switches Scan off for the tester in the console.
    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Features');
    await admin.features.choosePerson(team.tester.name);
    await admin.features.setFeature('scan', false);

    // 2. The tester loads the extension: no Scan tab, the other tabs are there.
    const ext = await extension();
    await ext.signedInAs(team.tester.email);
    await ext.shell.chooseWorkspace(team.name);
    await ext.shell.closeMenu().catch(() => undefined);
    await ext.shell.reload();
    await expect(ext.shell.tab('scan')).toHaveCount(0);
    await expect(ext.shell.tab('overview')).toBeVisible();

    // 3. In the console the tester has no Scans page either, and opening it by address shows a note.
    const tester = await asAdmin();
    await tester.signIn.signIn(team.tester);
    await tester.shell.expectReady();
    await expect(tester.shell.link('Scans')).toHaveCount(0);
    await tester.shell.openByAddress('Scans');
    await expect(tester.page.getByRole('alert')).toHaveText('A workspace admin has switched this feature off for you.');

    // 4. Switched back on: the tab returns after the panel fetches again, and the page returns in the console.
    await admin.features.setFeature('scan', true);
    await ext.shell.reload();
    await expect(ext.shell.tab('scan')).toBeVisible();
    await ext.shell.open('scan');
    await tester.page.reload();
    await tester.shell.expectReady();
    await expect(tester.shell.link('Scans')).toBeVisible();
  });

  test('@positive @negative Bulk authorize switched off hides the panel button and the console bulk approve', async ({ admin, asAdmin, data, extension }) => {
    const team = await data.team('feat-bulk', ['reviewer', 'tester']);
    const waiting = await data.submitCase(team.tester, team, { title: 'Bulk case waiting' });

    await admin.signIn.signIn(team.owner);
    await admin.shell.open('Features');
    await admin.features.choosePerson(team.reviewer.name);
    await admin.features.setFeature('bulkAuthorize', false);

    // Console, as the reviewer: no Bulk approve on Test cases.
    const reviewer = await asAdmin();
    await reviewer.signIn.signIn(team.reviewer);
    await reviewer.shell.open('Test cases');
    await expect(reviewer.testCases.row(waiting.id)).toBeVisible();
    await expect(reviewer.testCases.bulkOpen).toHaveCount(0);

    // Extension, as the reviewer: no Bulk authorize in Review.
    const ext = await extension();
    await ext.signedInAs(team.reviewer.email);
    await ext.shell.chooseWorkspace(team.name);
    await ext.shell.closeMenu().catch(() => undefined);
    await ext.shell.reload();
    await ext.shell.open('review');
    await expect(ext.panel.getByTestId('bulk-open')).toHaveCount(0);

    // Back on: both return.
    await admin.features.setFeature('bulkAuthorize', true);
    await reviewer.page.reload();
    await reviewer.shell.open('Test cases');
    await expect(reviewer.testCases.bulkOpen).toBeVisible();
    await ext.shell.reload();
    await ext.shell.open('review');
    await expect(ext.panel.getByTestId('bulk-open')).toBeVisible();
  });

  test('@negative a tester cannot switch features, in the console or through the API', async ({ asAdmin, data }) => {
    const team = await data.team('feat-deny', ['tester']);
    const tester = await asAdmin();
    await tester.signIn.signIn(team.tester);
    await tester.shell.expectReady();
    await expect(tester.shell.link('Features')).toHaveCount(0);

    const { error } = await team.tester.client.rpc('set_feature', { p_workspace: team.id, p_user: team.tester.id, p_feature: 'scan', p_enabled: false });
    expect(error?.message).toBeTruthy();
  });
});
