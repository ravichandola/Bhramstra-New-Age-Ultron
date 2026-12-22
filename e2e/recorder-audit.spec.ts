import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { recorderFixture } from '../scripts/audits/recorder-fixture';
import { startScanCompanionServer, type CompanionServerHandle } from '../server/scan/companion';
import { waitForPanel } from './panel';

// Recorder audit (docs/audits/2026-12-23-recorder-replay-audit.md). Every start, stop, checkpoint and replay uses
// real extension controls; the fixture's own event log is the ground truth, never the recorder's selectors.
// Evidence goes to test-results/recorder-audit; set AUDIT_OUT to keep a run as audit evidence under docs/audits.
const ROOT = resolve(process.env.AUDIT_OUT ?? 'test-results/recorder-audit');
test.setTimeout(240_000);
test.describe.configure({ mode: 'default' });
let appServer: Awaited<ReturnType<typeof recorderFixture>>;
let companion: CompanionServerHandle;
let context: BrowserContext;
let panel: Page;
let app: Page;
let started = 0;
let facts: Record<string, unknown>;

async function readRecording() {
  return panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const req = indexedDB.open('bhramastra_panel_db'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    const all = (table: string) => new Promise<unknown[]>((resolve, reject) => { const r = db.transaction(table).objectStore(table).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const data = { sessions: await all('sessions'), actions: await all('actions'), checkpoints: await all('checkpoints'), testCases: await all('testCases') };
    db.close(); return data;
  });
}
async function start() {
  await app.bringToFront();
  await panel.getByTestId('environment-select').click();
  await panel.getByTestId('environment-option-staging').click();
  await panel.getByTestId('start-recording-btn').click();
  await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
}
async function stop() {
  await panel.getByTestId('stop-btn').click();
  await expect(panel.getByTestId('tc-card').first()).toBeVisible();
}
async function exportsOpen() {
  await panel.getByTestId('tab-export').click();
  if (!(await panel.getByTestId('replay-btn').isVisible())) await panel.getByTestId('export-functional-toggle').click();
  await expect(panel.getByTestId('replay-btn')).toBeVisible();
}
async function checkpoint(kind: string, selector: string, expected?: string) {
  await panel.getByTestId('toggle-add-checkpoint').click();
  await panel.getByTestId('cp-kind-select').click();
  await panel.getByTestId(`cp-kind-select-option-${kind}`).click();
  await panel.getByTestId('pick-element-btn').click();
  await app.locator(selector).click();
  if (expected !== undefined) await panel.getByTestId('cp-expected-input').fill(expected);
  await panel.getByTestId('submit-checkpoint-btn').click();
  await expect(panel.getByTestId('checkpoint-form')).toHaveCount(0);
}
async function replay(name: string) {
  appServer.clear();
  const at = Date.now();
  await panel.getByTestId('replay-btn').click();
  await expect(panel.getByTestId('replay-result').or(panel.getByTestId('replay-error'))).toBeVisible({ timeout: 150_000 });
  facts[`${name}-ms`] = Date.now() - at;
  const text = await panel.getByTestId('replay-section').innerText();
  facts[name] = { text, events: [...appServer.events], visits: [...appServer.visits] };
  await panel.screenshot({ path: `${ROOT}/${test.info().title.replace(/\W+/g, '-')}-${name}.png`, fullPage: true });
  return text;
}

test.beforeEach(async () => {
  mkdirSync(ROOT, { recursive: true });
  started = Date.now(); facts = {};
  appServer = await recorderFixture();
  const runRoot = `${ROOT}/${test.info().title.replace(/\W+/g, '-')}`;
  companion = await startScanCompanionServer({ port: 0, pairingToken: 'disposable-audit-pairing', headless: true, runsDir: `${runRoot}/runs`, authDir: `${runRoot}/auth`, allowedOriginsFile: `${runRoot}/allowed-origins.json` });
  // Harness workaround: in headed Chromium with site isolation, Playwright's click into a cross-origin (out-of-process)
  // iframe lands on the <iframe> element in the parent, also without the extension. The frame stays cross-origin
  // for scripts with isolation off, so the recorder's cross-origin path is still what is tested.
  const isolationOff = test.info().title.includes('frame shadow') ? ['--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process'] : [];
  context = await chromium.launchPersistentContext('', { headless: false, reducedMotion: 'reduce', args: [...isolationOff, `--disable-extensions-except=${resolve('dist')}`, `--load-extension=${resolve('dist')}`] });
  context.setDefaultTimeout(12_000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const id = worker.url().split('/')[2];
  app = await context.newPage(); await app.goto(`${appServer.origin}/`);
  panel = await context.newPage(); await panel.setViewportSize({ width: 440, height: 960 });
  await panel.goto(`chrome-extension://${id}/sidepanel.html`); await waitForPanel(panel);
  // Complete the real pairing protocol before any capability preflight (GET omits Origin in Chromium).
  const paired = await fetch(`${companion.baseUrl}/v1/pair`, { method: 'POST', headers: { Origin: `chrome-extension://${id}`, Authorization: 'Bearer disposable-audit-pairing' } });
  expect(paired.ok).toBe(true);
  // Disposable connection setup only; no recordings, actions, checkpoints or results are injected.
  await panel.evaluate(async baseUrl => chrome.storage.local.set({ 'bhramastra:scanCompanionSettings': { baseUrl, pairingToken: 'disposable-audit-pairing' } }), companion.baseUrl);
  facts.environment = { browser: context.browser()?.version(), fixture: appServer.origin, companion: await (await fetch(`${companion.baseUrl}/v1/health`, { headers: { Authorization: 'Bearer disposable-audit-pairing' } })).json() };
});
test.afterEach(async ({}, info) => {
  const stem = info.title.replace(/\W+/g, '-');
  if (panel && !panel.isClosed()) {
    facts.recording = await readRecording().catch(e => ({ error: String(e) }));
    facts.panelText = await panel.locator('body').innerText().catch(() => '');
    await panel.screenshot({ path: `${ROOT}/${stem}-final.png`, fullPage: true }).catch(() => {});
  }
  facts.result = { status: info.status, expectedStatus: info.expectedStatus, durationMs: Date.now() - started, errors: info.errors.map(e => e.message) };
  writeFileSync(`${ROOT}/${stem}.json`, JSON.stringify(facts, null, 2));
  await context?.close(); await companion?.close(); await appServer?.close();
});

test('audit lifecycle checkpoints saved case and three UI replays', async () => {
  facts.groundTruth = ['Customer = Audit Co', 'Submit order', 'status = Order saved', 'Finish order enabled'];
  await start();
  await app.getByLabel('Customer', { exact: true }).fill('Audit Co');
  await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  await expect(app.locator('#outcome')).toHaveText('Order saved');
  await expect(app.locator('#finish')).toBeEnabled();
  await panel.getByTestId('pause-btn').click();
  await expect(panel.getByTestId('status-pill')).toHaveText('Paused');
  await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  await panel.getByTestId('resume-btn').click();
  await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
  await checkpoint('text_equals', '#outcome', 'Order saved');
  await checkpoint('enabled', '#finish');
  facts.recordAndCheckpointMs = Date.now() - started;
  await stop();
  facts.savedMs = Date.now() - started;
  const recording = await readRecording(); facts.beforeReplay = recording;
  expect(JSON.stringify(recording.actions)).not.toContain('Save draft');
  await panel.reload(); await waitForPanel(panel);
  await exportsOpen();
  for (let i = 1; i <= 3; i++) {
    expect(await replay(`run${i}`)).toContain('Green');
    expect(appServer.events).toContainEqual({ action: 'submit', value: 'saved' });
  }
  // Click the visible label: the radio itself is intentionally screen-reader-only.
  await panel.getByText('JSON (.json)', { exact: true }).click();
  facts.exportPreview = JSON.parse(await panel.getByTestId('export-preview').locator('code').innerText());
  await panel.getByText('Playwright (.spec.ts)', { exact: true }).click();
  const spec = await panel.getByTestId('export-preview').locator('code').innerText();
  const downloadWaiting = panel.waitForEvent('download');
  await panel.getByTestId('export-download-btn').click();
  const download = await downloadWaiting;
  expect(await download.failure()).toBeNull();
  await download.saveAs(`${ROOT}/downloaded-recording.spec.ts`);
  facts.download = { filename: download.suggestedFilename(), completed: true };
  const dir = resolve('.replay-tmp/audit-downloaded-export'); mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/exported.spec.ts`, spec);
  writeFileSync(`${dir}/playwright.config.ts`, `import {defineConfig} from '@playwright/test'; export default defineConfig({testDir:'.',retries:0,use:{headless:true}});`);
  appServer.clear();
  const exported = await promisify(execFile)(process.execPath, [resolve('node_modules/@playwright/test/cli.js'), 'test', '-c', `${dir}/playwright.config.ts`, '--reporter=json'], { timeout: 90_000 });
  facts.exportRun = JSON.parse(exported.stdout);
  expect(appServer.events).toContainEqual({ action: 'submit', value: 'saved' });
  await panel.getByTestId('tab-review').click();
  await panel.getByRole('textbox', { name: 'Summary', exact: true }).fill('Audit customer submits an order');
  await panel.getByTestId('tc-author-checked').check();
  await panel.getByTestId('tc-author').fill('Audit Author');
  await panel.getByTestId('tc-submit').click();
  await panel.getByRole('checkbox', { name: 'I compared the expected results with the spec.' }).check();
  await panel.getByRole('textbox', { name: 'Authorized tester name' }).fill('Audit Reviewer');
  await panel.getByRole('button', { name: 'Authorize', exact: true }).click();
  await panel.getByTestId('tab-repository').click();
  await panel.getByTestId('repo-tab-automation').click();
  await panel.getByTestId('automation-suite-new').click();
  await panel.getByTestId('automation-suite-name').fill('Audit orders suite');
  await panel.getByTestId('automation-suite-save').click();
  await panel.getByTestId('automation-add').locator('summary').click();
  await panel.getByTestId('automation-pick-all').click();
  await panel.getByTestId('automation-add-selected').click();
  await panel.getByTestId('reg-base-url').fill(appServer.origin);
  await panel.getByTestId('reg-base-url').blur();
  appServer.clear();
  await panel.getByTestId('reg-run').click();
  await expect(panel.getByTestId('reg-summary')).toBeVisible({ timeout: 90_000 });
  facts.suite = { text: await panel.getByTestId('reg-section').innerText(), events: [...appServer.events] };
  expect(await panel.getByTestId('reg-summary').innerText()).toMatch(/1 passed/);
  expect(await panel.getByTestId('reg-summary').innerText()).not.toMatch(/[1-9]\d* (failed|flaky|skipped)/);
  await expect(panel.locator('[data-testid^="reg-status-"]')).toHaveText(['Passed']);
  expect(appServer.events).toContainEqual({ action: 'submit', value: 'saved' });
  await panel.screenshot({ path: `${ROOT}/lifecycle-suite.png`, fullPage: true });
});

test('audit duplicate row resilience after reorder wrapper delay and changed counter', async () => {
  facts.groundTruth = ['Edit beta only', 'Open cart'];
  await start();
  await app.locator('[data-row-id="beta"]').getByRole('button', { name: 'Edit', exact: true }).click();
  await app.getByRole('button', { name: 'Cart (1)', exact: true }).click();
  await stop(); await exportsOpen();
  for (const [i, mutation] of ['reorder-first', 'reorder-last wrapper duplicate', 'reorder-first wrapper duplicate delay'].entries()) {
    appServer.mutate(mutation);
    const text = await replay(`mutation${i + 1}`);
    expect(text).toContain('Green');
    expect(appServer.events.filter(e => e.action === 'edit')).toEqual([{ action: 'edit', value: 'beta' }]);
    expect(appServer.events).toContainEqual({ action: 'cart', value: 'opened' });
  }
});

test('audit action only green when business outcome fails', async () => {
  facts.groundTruth = ['Submit should save order; action-only test has no outcome assertion'];
  await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  await expect(app.locator('#outcome')).toHaveText('Order saved');
  await stop(); await exportsOpen(); appServer.mutate('business-fail');
  const text = await replay('business-refused');
  expect(appServer.events).toContainEqual({ action: 'submit', value: 'refused' });
  facts.greenWithoutBusinessCheck = text.includes('Green');
  // Green here means only that the actions ran, and the panel now says so.
  await expect(panel.getByTestId('replay-no-checks')).toContainText('nothing checked the outcome');
});

test('audit intentionally wrong checkpoint fails in panel replay', async () => {
  facts.groundTruth = ['Actual Order saved must not satisfy expected Order LOST'];
  await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  await checkpoint('text_equals', '#outcome', 'Order LOST');
  await stop(); await exportsOpen();
  const text = await replay('wrong-check');
  expect(text).toContain('Failed'); expect(text).toContain('Order LOST');
});

test('audit missing recorded target produces failure', async () => {
  facts.groundTruth = ['Submit order removed before replay; replay must fail rather than click another button'];
  await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  await stop(); await exportsOpen(); appServer.mutate('missing');
  const text = await replay('missing-target');
  expect(text).toContain('Failed');
  expect(text).toContain('Submit order');
  expect(text).toMatch(/Timeout 15000ms exceeded/);
  expect(text).toMatch(/getByRole\('button', \{ name: 'Submit order'/);
  expect(facts['missing-target-ms']).toBeLessThan(45_000);
  expect(text).not.toMatch(/Executable doesn't exist|browserType.launch|produced no report/);
  expect(appServer.visits.filter(v => v.path === '/').length).toBeGreaterThanOrEqual(2);
  expect(appServer.events.some(e => e.action === 'submit')).toBe(false);
});

test('audit form controls custom widgets and dynamic id replay', async () => {
  facts.groundTruth = { customer: 'Audit Co', reference: 'REF-AUDIT', search: 'widgets', notes: 'Local test notes', check: 'true', radio: 'express', region: 'west', draft: 'saved', icon: 'expanded', card: 'selected', rich: 'Rich audit note', modal: 'confirmed', city: 'Pune' };
  await start();
  await app.getByLabel('Customer', { exact: true }).fill('Audit Co');
  await app.getByLabel('Reference', { exact: true }).fill('REF-AUDIT');
  await app.getByPlaceholder('Search inventory').fill('widgets');
  await app.getByLabel('Notes', { exact: true }).fill('Local test notes');
  await app.getByLabel('Priority', { exact: true }).check();
  await app.getByLabel('Express', { exact: true }).check();
  await app.getByRole('combobox').selectOption('west');
  await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  await app.getByRole('button', { name: 'Expand details', exact: true }).locator('svg').click();
  await app.getByRole('button', { name: 'Select premium plan', exact: true }).click();
  await app.getByRole('textbox', { name: 'Rich note', exact: true }).fill('Rich audit note');
  await app.getByRole('button', { name: 'Open dialog', exact: true }).click();
  await app.getByRole('button', { name: 'Confirm choice', exact: true }).click();
  await app.getByRole('button', { name: 'Choose city', exact: true }).click();
  await app.getByRole('option', { name: 'Pune', exact: true }).click();
  await stop(); await exportsOpen(); appServer.mutate('dynamic');
  const text = await replay('forms');
  expect(text).toContain('Green');
  for (const [action, value] of Object.entries(facts.groundTruth as Record<string, string>)) expect(appServer.events, action).toContainEqual({ action, value });
});

test('audit cancel short replay before its business action', async () => {
  facts.groundTruth = ['Cancel while Submit is waiting; no order should be submitted afterwards'];
  await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  await stop(); await exportsOpen(); appServer.mutate('slow'); appServer.clear();
  const replayClickedAt = Date.now();
  await panel.getByTestId('replay-btn').click();
  await expect(panel.getByTestId('replay-cancel-btn')).toBeVisible();
  await panel.getByTestId('replay-cancel-btn').click();
  const cancelledAt = Date.now();
  await expect(panel.getByTestId('replay-cancelled')).toContainText('Replay cancelled');
  facts.cancelTiming = { replayClickedAt, cancelledAt, cancelShownAt: Date.now() };
  // Give a run that was not stopped time to reach the button, which enables after 4 s.
  await app.waitForTimeout(6_000);
  const text = await panel.getByTestId('replay-section').innerText();
  facts.cancel = { text, events: [...appServer.events], visits: appServer.visits.filter(v => v.at >= replayClickedAt - 1000) };
  expect(text).not.toContain('Green');
  await expect(panel.getByTestId('replay-result')).toHaveCount(0);
  expect(appServer.events).not.toContainEqual({ action: 'submit', value: 'saved' });
});

test('audit frame shadow modal hover date dialog upload replay', async () => {
  facts.groundTruth = ['same-origin and cross-origin frame save', 'both shadow buttons', 'hover action', 'date', 'dialog accepted', 'upload name'];
  await start();
  await app.frameLocator('iframe[title="Same origin"]').getByRole('button', { name: 'Frame save' }).click();
  await app.frameLocator('iframe[title="Other origin"]').getByRole('button', { name: 'Frame save' }).click();
  await app.getByRole('button', { name: 'Open shadow save', exact: true }).click();
  // The closed root is inaccessible to Playwright's DOM; use its real rendered button point.
  const host = (await app.locator('#closed-host').boundingBox())!;
  await app.mouse.click(host.x + 55, host.y + 20);
  await app.locator('.hover').hover();
  await app.getByRole('button', { name: 'Reveal action', exact: true }).click();
  await app.getByLabel('Ship date', { exact: true }).fill('2027-04-15');
  await app.getByLabel('Attachment', { exact: true }).setInputFiles({ name: 'audit.txt', mimeType: 'text/plain', buffer: Buffer.from('audit fixture only') });
  app.once('dialog', dialog => void dialog.accept());
  await app.getByRole('button', { name: 'Ask confirmation', exact: true }).click();
  await expect.poll(() => appServer.events.filter(e => e.action === 'closed').length).toBe(1);
  await stop(); await exportsOpen();
  const text = await replay('special-controls');
  expect(text).toContain('Green');
  expect(appServer.events.filter(e => e.action === 'frame')).toHaveLength(2);
  for (const [action,value] of [['open','saved'],['closed','saved'],['hover','revealed'],['date','2027-04-15'],['confirm','yes']]) expect(appServer.events, action).toContainEqual({ action, value });
  // Known gap (audit finding 8): a panel replay has no file to upload (UPLOAD_1 is never set), so the step passes
  // without uploading anything. Recorded here as a fact, not asserted as correct.
  facts.uploadReplayed = appServer.events.some(e => e.action === 'upload');
});

test('audit review edit reorder delete and locator alternative persistence', async () => {
  facts.groundTruth = ['Three recorded clicks; reorder, edit and delete via Review; select an alternate unique locator in All steps'];
  await start();
  await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  await app.getByRole('button', { name: 'Cart (1)', exact: true }).click();
  await stop();
  await panel.getByTestId('tc-toggle-2').click();
  await panel.getByTestId('tc-action-2').fill('Submit the audit order');
  await panel.getByTestId('tc-expected-2').fill('The intended order is saved');
  await panel.getByTestId('tc-move-up-2').click();
  await expect(panel.getByTestId('tc-step-1')).toContainText('Submit the audit order');
  await panel.getByTestId('tc-toggle-3').click();
  await panel.getByTestId('tc-delete-3').click();
  await panel.getByRole('button', { name: 'Delete step', exact: true }).click();
  await expect(panel.locator('[data-testid^="tc-step-"]')).toHaveCount(2);
  await panel.reload(); await waitForPanel(panel); await panel.getByTestId('tab-review').click();
  await expect(panel.getByTestId('tc-step-1')).toContainText('Submit the audit order');
  facts.reviewAfter = await readRecording();
  await panel.getByTestId('tab-overview').click();
  await panel.getByTestId('section-steps').click();
  await panel.getByTestId('action-row-1').click();
  await panel.getByRole('button', { name: 'Highlight matches', exact: true }).click();
  await expect(panel.getByText('1 current matches. Highlighted up to 20 elements.', { exact: true })).toBeVisible();
  await panel.getByRole('combobox', { name: 'Locator alternative', exact: true }).click();
  facts.locatorAlternatives = await panel.getByRole('option').allTextContents();
  await panel.getByRole('option').filter({ hasText: 'Exact visible text' }).first().click();
  await expect(panel.getByText('Locator selection saved for export.', { exact: true })).toBeVisible();
  facts.locatorAfter = await readRecording();
  await exportsOpen();
  await expect(panel.getByTestId('replay-source')).toContainText('test case from Review (2 steps)');
  facts.replayAfterReviewEdits = await replay('after-review-edits');
  expect(facts.replayAfterReviewEdits).toContain('Green');
  // Review moved Submit first and deleted Cart: the replay does the same.
  expect(appServer.events.map(e => e.action)).toEqual(['submit', 'draft']);
});

test('audit successful live checkpoint versus failed replay and HTML report', async () => {
  facts.groundTruth = ['Live check passes, business later refuses; replay must fail; downloaded report must be distinguishable from run results'];
  await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  await checkpoint('text_equals', '#outcome', 'Order saved');
  await stop(); await exportsOpen(); appServer.mutate('business-fail');
  const refused = await replay('refused-with-check');
  expect(refused).toContain('Failed');
  // The check finds #outcome, not its text, so the report shows what the app said instead of "not found".
  expect(refused).toContain('Order refused');
  expect(refused).not.toContain('element(s) not found');
  await panel.getByText('Report (.html)', { exact: true }).click();
  await expect(panel.getByTestId('bug-export-download-btn')).toBeVisible();
  const html = await panel.getByTestId('export-preview').locator('code').innerText();
  writeFileSync(`${ROOT}/live-check-versus-replay-report.html`, html);
  const downloading = panel.waitForEvent('download');
  await panel.getByTestId('export-download-btn').click();
  const download = await downloading;
  await download.saveAs(`${ROOT}/downloaded-live-check-versus-replay-report.html`);
  facts.htmlReport = { containsFailed: /Failed/.test(html), containsReplay: /replay/i.test(html), containsLivePassed: /Passed|Pass|Checked/.test(html), htmlPath: 'live-check-versus-replay-report.html' };
});
