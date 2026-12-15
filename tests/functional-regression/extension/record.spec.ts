import { expect, test } from '../fixtures';

test.describe('Extension: record', () => {
  test('@positive a journey is recorded step by step: typing, clicking and navigating', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    const app = await ext.openApp(testApp.url('/login'));
    await ext.record.addEnvironment('Test shop');
    await ext.record.startOn(app);
    await expect(ext.shell.status).toHaveText('Recording');

    await app.getByLabel('Email').fill('shopper@example.com');
    await app.getByLabel('Password').fill('secret');
    await app.getByRole('button', { name: 'Sign in' }).click();
    await expect(app.getByText('Welcome back, shopper')).toBeVisible();
    await app.getByRole('link', { name: 'Products' }).click();

    await ext.record.expectStep(/shopper@example.com/);
    await ext.record.expectStep(/Sign in/);
    await ext.record.expectStep(/Navigate to \/products/);
    await ext.record.stopRecording();
    await expect(ext.review.cards).toHaveCount(1);
  });

  test('@positive pause stops capturing and resume starts again', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    const app = await ext.openApp(testApp.url('/products'));
    await ext.record.addEnvironment('Test shop');
    await ext.record.startOn(app);
    await app.getByRole('button', { name: 'Add to cart' }).first().click();
    await ext.record.expectStepCount(1);

    await ext.record.pause.click();
    await expect(ext.shell.status).toHaveText('Paused');
    await app.getByRole('button', { name: 'Add to cart' }).nth(1).click();
    await app.waitForTimeout(1_000);
    await ext.record.expectStepCount(1);

    await ext.record.resume.click();
    await expect(ext.shell.status).toHaveText('Recording');
    await app.bringToFront();
    await app.getByRole('button', { name: 'Add to cart' }).first().click();
    await ext.record.expectStepCount(2);
  });

  test('@negative recording cannot start without an environment, and an empty environment name is refused', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    await ext.openApp(testApp.url('/'));
    await expect(ext.record.start).toBeDisabled();
    await ext.record.trySaveEmptyEnvironment();
    await expect(ext.panel.getByText('Enter an environment name.')).toBeVisible();
    await expect(ext.record.start).toBeDisabled();
  });

  test('@negative stopping with no steps drafts no test case', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    const app = await ext.openApp(testApp.url('/'));
    await ext.record.addEnvironment('Test shop');
    await ext.record.startOn(app);
    await expect(ext.record.noActions).toBeVisible();
    await ext.record.stopRecording();
    await ext.shell.open('review');
    await expect(ext.review.empty).toBeVisible();
  });

  test('@positive a saved environment is deleted after confirming', async ({ extension }) => {
    const ext = await extension();
    await ext.asGuest();
    await ext.record.addEnvironment('Throwaway env');
    await ext.record.deleteEnvironment();
    await expect(ext.record.environment).not.toContainText('Throwaway env');
  });
});
