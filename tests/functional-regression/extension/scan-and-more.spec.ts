import { expect, test } from '../fixtures';

test.describe('Extension: scan', () => {
  test('@positive a quick audit of a broken page reports its problems', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    const app = await ext.openApp(testApp.url('/broken'));
    await ext.shell.open('scan');
    await ext.scan.quickAudit(app);
    await expect(ext.panel.getByText(/alt|label|name/i).first()).toBeVisible({ timeout: 60_000 });
  });

  test('@negative a quick audit cannot scan the extension itself or a non-web page', async ({ extension }) => {
    const ext = await extension();
    await ext.asGuest();
    await ext.shell.open('scan');
    await ext.panel.bringToFront();
    await ext.panel.getByTestId('refresh-active-tab-btn').click();
    await expect(ext.scan.startButton).toBeDisabled();
  });
});

test.describe('Extension: repository, metrics and theme', () => {
  test('@positive the repository shows its four views, and a manual suite is created', async ({ extension }) => {
    const ext = await extension();
    await ext.asGuest();
    await ext.shell.open('repository');
    for (const view of ['manual', 'automation', 'elements', 'blocks'] as const) await ext.repository.open(view);
    await ext.repository.open('manual');
    await expect(ext.repository.manualEmpty).toBeVisible();
    await ext.repository.newManualSuite('Smoke by hand');
    await expect(ext.panel.getByText('Smoke by hand').first()).toBeVisible();
  });

  test('@negative metrics show no Web Vitals before anything is recorded', async ({ extension }) => {
    const ext = await extension();
    await ext.asGuest();
    await ext.shell.open('metrics');
    await expect(ext.metrics.vital('LCP')).toHaveCount(0);
  });

  test('@positive after a recording, metrics show the Web Vitals cards and every view opens', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    const app = await ext.openApp(testApp.url('/products'));
    await ext.record.addEnvironment('Test shop');
    await ext.record.startOn(app);
    await app.getByRole('button', { name: 'Add to cart' }).first().click();
    await app.getByRole('link', { name: 'Cart' }).click();
    await ext.record.expectStep(/Navigate to \/cart/);
    await ext.record.stopRecording();
    await ext.shell.open('metrics');
    for (const vital of ['LCP', 'CLS', 'FCP', 'TTFB'] as const) await expect(ext.metrics.vital(vital)).toBeVisible();
    for (const view of ['explore', 'compare', 'activity', 'performance'] as const) await ext.metrics.open(view);
  });

  test('@positive the theme cycles and is kept after reopening the panel', async ({ extension }) => {
    const ext = await extension();
    await ext.asGuest();
    const before = await ext.shell.themeToggle.getAttribute('aria-label');
    await ext.shell.themeToggle.click();
    const after = await ext.shell.themeToggle.getAttribute('aria-label');
    expect(after).not.toBe(before);
    await ext.shell.reload();
    await expect(ext.shell.themeToggle).toHaveAttribute('aria-label', after!);
  });
});
