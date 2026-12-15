import { readFile } from 'node:fs/promises';
import { expect, test } from '../fixtures';

test.describe('Extension: export', () => {
  test('@positive a recording exports as a Playwright script, JSON and CSV, with a preview', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    const app = await ext.openApp(testApp.url('/products'));
    await ext.record.addEnvironment('Test shop');
    await ext.record.startOn(app);
    await app.getByRole('button', { name: 'Add to cart' }).first().click();
    await ext.record.expectStep(/Add to cart/);
    await ext.record.stopRecording();

    await ext.shell.open('export');
    await ext.exporter.openScripts();
    await expect(ext.exporter.preview).toContainText("import { test, expect } from '@playwright/test';");

    // Downloads come from a blob, so the file name is an id: check the status line and the content instead.
    const script = await ext.exporter.downloadFile();
    await expect(ext.exporter.status).toContainText('.spec.ts');
    const code = await readFile((await script.path())!, 'utf8');
    expect(code).toContain("from '@playwright/test'");
    expect(code).toContain('Add to cart');

    await ext.exporter.chooseFormat('json');
    const json = await ext.exporter.downloadFile();
    await expect(ext.exporter.status).toContainText('.json');
    expect(JSON.stringify(JSON.parse(await readFile((await json.path())!, 'utf8')))).toContain('Add to cart');

    await ext.exporter.chooseFormat('csv');
    const csv = await ext.exporter.downloadFile();
    await expect(ext.exporter.status).toContainText('.csv');
    expect((await readFile((await csv.path())!, 'utf8')).split('\n').length).toBeGreaterThan(1);
  });

  test('@negative with nothing recorded there is nothing to download', async ({ extension }) => {
    const ext = await extension();
    await ext.asGuest();
    await ext.shell.open('export');
    await expect(ext.exporter.download).toHaveCount(0);
  });

  test('@positive delete all data empties every tab after confirming', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    const app = await ext.openApp(testApp.url('/products'));
    await ext.record.addEnvironment('Test shop');
    await ext.record.startOn(app);
    await app.getByRole('button', { name: 'Add to cart' }).first().click();
    await ext.record.expectStep(/Add to cart/);
    await ext.record.stopRecording();

    await ext.shell.open('export');
    await ext.exporter.deleteAllData();
    await ext.shell.open('review');
    await expect(ext.review.empty).toBeVisible();
  });
});
