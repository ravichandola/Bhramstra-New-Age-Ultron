import type { Page } from '@playwright/test';
import { runReplay, type ReplayRequest } from '../../../server/scan/replay';
import { expect, test } from '../fixtures';
import type { ExtensionPanel } from '../pages/panel';

/** Controls that are hard to record: what the recorder writes, and whether it replays. */

async function record(ext: ExtensionPanel, url: string): Promise<Page> {
  await ext.asGuest();
  const app = await ext.openApp(url);
  await ext.record.addEnvironment('Widgets');
  await ext.record.startOn(app);
  return app;
}

/** The recording as the panel stored it: what the quick Replay button sends to the companion. */
async function storedRecording(panel: Page): Promise<ReplayRequest> {
  return panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const open = indexedDB.open('bhramastra_panel_db');
      open.onsuccess = () => done(open.result);
      open.onerror = () => fail(open.error);
    });
    const all = (table: string) =>
      new Promise<any[]>((done, fail) => {
        const request = db.transaction(table).objectStore(table).getAll();
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
    const [sessions, actions, checkpoints] = await Promise.all([all('sessions'), all('actions'), all('checkpoints')]);
    db.close();
    return { session: sessions.at(-1), actions: actions.sort((a, b) => a.step - b.step), checkpoints };
  });
}

test.describe('Extension: capture of hard controls', () => {
  test('@positive a plain div that reacts is a step; plain text is not', async ({ extension, testApp }) => {
    const ext = await extension();
    const app = await record(ext, testApp.url('/widgets'));

    await app.locator('#prose').click();
    await app.getByText('Mark as read').click();
    await ext.record.expectStep(/Mark as read/);
    await app.waitForTimeout(1_000);
    await ext.record.expectStepCount(1);
  });

  test('@positive canvas point, closed shadow typing, open shadow and a virtual list are recorded and replay', async ({ extension, testApp }) => {
    test.setTimeout(180_000);
    const ext = await extension();
    const app = await record(ext, testApp.url('/widgets'));

    await app.locator('#map').click({ position: { x: 20, y: 20 } });
    await app.getByRole('button', { name: 'Confirm point' }).click();
    await ext.record.expectStep(/Confirm point/);

    await app.locator('#city-field').click();
    await app.keyboard.type('Pune');
    await expect(app.locator('#city-status')).toHaveText('City: Pune');
    await app.getByRole('button', { name: 'Shadow save' }).click();
    await ext.record.expectStep(/Pune/);
    await ext.record.expectStep(/Shadow save/);

    await app.locator('#list').evaluate((list) => { list.scrollTop = 1200; });
    await app.getByRole('button', { name: 'Open row 90' }).click();
    await ext.record.expectStep(/Open row 90/);
    await ext.record.stopRecording();

    const recording = await storedRecording(ext.panel);
    const step = (text: string) => recording.actions.find((a) => a.label.includes(text))!;
    expect(recording.actions.find((a) => a.position && a.kind === 'click')).toBeTruthy();
    expect(step('Pune').locator?.unsupported).toContain('closed shadow');
    expect(step('Open row 90').scrollReveal).toMatchObject({ container: '#list' });

    // Closed first: the replay runs Playwright again, which would trip over this browser's open trace.
    await ext.close();

    // The same spec builder the Replay button and the export use. Each later step exists only if the earlier
    // one landed: the canvas must be clicked at the point, and the list must be scrolled.
    const result = await runReplay(recording, { headless: true });
    expect(result.error).toBeUndefined();
    expect(result.passed).toBe(true);
  });

  test('@negative a page with a PDF viewer says what cannot be recorded', async ({ extension, testApp }) => {
    const ext = await extension();
    const app = await record(ext, testApp.url('/pdf'));
    await app.getByRole('button', { name: 'Back to list' }).click();
    await ext.record.expectStep(/Back to list/);
    await ext.panel.getByTestId('capture-gaps-collapsible').click();
    await expect(ext.panel.getByTestId('gaps-list')).toContainText('PDF viewer cannot be recorded');
  });

  test('@positive the AI tester sees buttons in shadow roots and frames', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    await ext.openApp(testApp.url('/widgets'));
    const names = () =>
      ext.panel.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        const reply = await chrome.tabs.sendMessage(tab!.id!, { type: 'AGENT_OBSERVE' });
        return (reply?.observation?.elements ?? []).map((e: { name: string }) => e.name);
      }, `${testApp.origin}/widgets`);
    await expect.poll(names).toEqual(expect.arrayContaining(['Shadow save', 'Frame help']));
  });
});
