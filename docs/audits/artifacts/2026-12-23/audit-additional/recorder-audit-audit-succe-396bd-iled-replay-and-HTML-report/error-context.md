# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: recorder-audit.spec.ts >> audit successful live checkpoint versus failed replay and HTML report
- Location: e2e/recorder-audit.spec.ts:308:1

# Error details

```
Error: locator.innerText: Error: strict mode violation: getByTestId('export-preview').locator('code') resolved to 2 elements:
    1) <code># the step "Text equals: Order saved" completes (…</code> aka getByText('# the step "Text equals:')
    2) <code><!doctype html>↵<html lang="en">↵<head>↵<meta cha…</code> aka getByText('<!doctype html> <html lang="')

Call log:
  - waiting for getByTestId('export-preview').locator('code')

```

# Test source

```ts
  215 |   facts.groundTruth = { customer: 'Audit Co', reference: 'REF-AUDIT', search: 'widgets', notes: 'Local test notes', check: 'true', radio: 'express', region: 'west', draft: 'saved', icon: 'expanded', card: 'selected', rich: 'Rich audit note', modal: 'confirmed', city: 'Pune' };
  216 |   await start();
  217 |   await app.getByLabel('Customer', { exact: true }).fill('Audit Co');
  218 |   await app.getByLabel('Reference', { exact: true }).fill('REF-AUDIT');
  219 |   await app.getByPlaceholder('Search inventory').fill('widgets');
  220 |   await app.getByLabel('Notes', { exact: true }).fill('Local test notes');
  221 |   await app.getByLabel('Priority', { exact: true }).check();
  222 |   await app.getByLabel('Express', { exact: true }).check();
  223 |   await app.getByLabel('Region', { exact: true }).selectOption('west');
  224 |   await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  225 |   await app.getByRole('button', { name: 'Expand details', exact: true }).locator('svg').click();
  226 |   await app.getByRole('button', { name: 'Select premium plan', exact: true }).click();
  227 |   await app.getByRole('textbox', { name: 'Rich note', exact: true }).fill('Rich audit note');
  228 |   await app.getByRole('button', { name: 'Open dialog', exact: true }).click();
  229 |   await app.getByRole('button', { name: 'Confirm choice', exact: true }).click();
  230 |   await app.getByRole('button', { name: 'Choose city', exact: true }).click();
  231 |   await app.getByRole('option', { name: 'Pune', exact: true }).click();
  232 |   await stop(); await exportsOpen(); appServer.mutate('dynamic');
  233 |   const text = await replay('forms');
  234 |   expect(text).toContain('Green');
  235 |   for (const [action, value] of Object.entries(facts.groundTruth as Record<string, string>)) expect(appServer.events, action).toContainEqual({ action, value });
  236 | });
  237 | 
  238 | test('audit cancel short replay before its business action', async () => {
  239 |   facts.groundTruth = ['Cancel while Submit is waiting; no order should be submitted afterwards'];
  240 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  241 |   await stop(); await exportsOpen(); appServer.mutate('slow'); appServer.clear();
  242 |   await panel.getByTestId('replay-btn').click();
  243 |   await expect(panel.getByTestId('replay-cancel-btn')).toBeVisible();
  244 |   await panel.getByTestId('replay-cancel-btn').click();
  245 |   await expect(panel.getByTestId('replay-result').or(panel.getByTestId('replay-error'))).toBeVisible({ timeout: 25_000 });
  246 |   const text = await panel.getByTestId('replay-section').innerText();
  247 |   facts.cancel = { text, events: [...appServer.events] };
  248 |   expect(text).not.toContain('Green');
  249 |   expect(appServer.events).not.toContainEqual({ action: 'submit', value: 'saved' });
  250 | });
  251 | 
  252 | test('audit frame shadow modal hover date dialog upload replay', async () => {
  253 |   facts.groundTruth = ['same-origin and cross-origin frame save', 'both shadow buttons', 'hover action', 'date', 'dialog accepted', 'upload name'];
  254 |   await start();
  255 |   await app.frameLocator('iframe[title="Same origin"]').getByRole('button', { name: 'Frame save' }).click();
  256 |   await app.frameLocator('iframe[title="Other origin"]').getByRole('button', { name: 'Frame save' }).click();
  257 |   await app.getByRole('button', { name: 'Open shadow save', exact: true }).click();
  258 |   // The closed root is inaccessible to Playwright's DOM; use its real rendered button point.
  259 |   const host = (await app.locator('#closed-host').boundingBox())!;
  260 |   await app.mouse.click(host.x + 55, host.y + 20);
  261 |   await app.locator('.hover').hover();
  262 |   await app.getByRole('button', { name: 'Reveal action', exact: true }).click();
  263 |   await app.getByLabel('Ship date', { exact: true }).fill('2027-04-15');
  264 |   await app.getByLabel('Attachment', { exact: true }).setInputFiles({ name: 'audit.txt', mimeType: 'text/plain', buffer: Buffer.from('audit fixture only') });
  265 |   app.once('dialog', dialog => void dialog.accept());
  266 |   await app.getByRole('button', { name: 'Ask confirmation', exact: true }).click();
  267 |   await expect.poll(() => appServer.events.filter(e => e.action === 'closed').length).toBe(1);
  268 |   await stop(); await exportsOpen();
  269 |   const text = await replay('special-controls');
  270 |   expect(text).toContain('Green');
  271 |   expect(appServer.events.filter(e => e.action === 'frame')).toHaveLength(2);
  272 |   for (const [action,value] of [['open','saved'],['closed','saved'],['hover','revealed'],['date','2027-04-15'],['confirm','yes'],['upload','audit.txt']]) expect(appServer.events, action).toContainEqual({ action, value });
  273 | });
  274 | 
  275 | test('audit review edit reorder delete and locator alternative persistence', async () => {
  276 |   facts.groundTruth = ['Three recorded clicks; reorder, edit and delete via Review; select an alternate unique locator in All steps'];
  277 |   await start();
  278 |   await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  279 |   await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  280 |   await app.getByRole('button', { name: 'Cart (1)', exact: true }).click();
  281 |   await stop();
  282 |   await panel.getByTestId('tc-toggle-2').click();
  283 |   await panel.getByTestId('tc-action-2').fill('Submit the audit order');
  284 |   await panel.getByTestId('tc-expected-2').fill('The intended order is saved');
  285 |   await panel.getByTestId('tc-move-up-2').click();
  286 |   await expect(panel.getByTestId('tc-step-1')).toContainText('Submit the audit order');
  287 |   await panel.getByTestId('tc-toggle-3').click();
  288 |   await panel.getByTestId('tc-delete-3').click();
  289 |   await panel.getByRole('button', { name: 'Delete step', exact: true }).click();
  290 |   await expect(panel.locator('[data-testid^="tc-step-"]')).toHaveCount(2);
  291 |   await panel.reload(); await waitForPanel(panel); await panel.getByTestId('tab-review').click();
  292 |   await expect(panel.getByTestId('tc-step-1')).toContainText('Submit the audit order');
  293 |   facts.reviewAfter = await readRecording();
  294 |   await panel.getByTestId('tab-overview').click();
  295 |   await panel.getByTestId('section-steps').click();
  296 |   await panel.getByTestId('action-row-1').click();
  297 |   await panel.getByRole('button', { name: 'Highlight matches', exact: true }).click();
  298 |   await expect(panel.getByText('1 current matches. Highlighted up to 20 elements.', { exact: true })).toBeVisible();
  299 |   await panel.getByRole('combobox', { name: 'Locator alternative', exact: true }).click();
  300 |   facts.locatorAlternatives = await panel.getByRole('option').allTextContents();
  301 |   await panel.getByRole('option').filter({ hasText: 'Exact visible text' }).first().click();
  302 |   await expect(panel.getByText('Locator selection saved for export.', { exact: true })).toBeVisible();
  303 |   facts.locatorAfter = await readRecording();
  304 |   await exportsOpen();
  305 |   facts.replayAfterReviewEdits = await replay('after-review-edits');
  306 | });
  307 | 
  308 | test('audit successful live checkpoint versus failed replay and HTML report', async () => {
  309 |   facts.groundTruth = ['Live check passes, business later refuses; replay must fail; downloaded report must be distinguishable from run results'];
  310 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  311 |   await checkpoint('text_equals', '#outcome', 'Order saved');
  312 |   await stop(); await exportsOpen(); appServer.mutate('business-fail');
  313 |   expect(await replay('refused-with-check')).toContain('Failed');
  314 |   await panel.getByText('Report (.html)', { exact: true }).click();
> 315 |   const html = await panel.getByTestId('export-preview').locator('code').innerText();
      |                                                                          ^ Error: locator.innerText: Error: strict mode violation: getByTestId('export-preview').locator('code') resolved to 2 elements:
  316 |   writeFileSync(`${ROOT}/live-check-versus-replay-report.html`, html);
  317 |   const downloading = panel.waitForEvent('download');
  318 |   await panel.getByTestId('export-download-btn').click();
  319 |   const download = await downloading;
  320 |   await download.saveAs(`${ROOT}/downloaded-live-check-versus-replay-report.html`);
  321 |   facts.htmlReport = { containsFailed: /Failed/.test(html), containsReplay: /replay/i.test(html), containsLivePassed: /Passed|Pass|Checked/.test(html), htmlPath: 'live-check-versus-replay-report.html' };
  322 | });
  323 | 
```