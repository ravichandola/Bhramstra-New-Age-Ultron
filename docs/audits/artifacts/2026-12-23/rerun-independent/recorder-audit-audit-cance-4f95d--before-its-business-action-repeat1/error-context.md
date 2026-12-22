# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: recorder-audit.spec.ts >> audit cancel short replay before its business action
- Location: e2e/recorder-audit.spec.ts:241:1

# Error details

```
Error: expect(received).not.toContain(expected) // indexOf

Expected substring: not "Green"
Received string:        "Replay in browser

Green · 5.3s

✓
Step 1: Click on \"Submit order\" button"
```

# Test source

```ts
  151 |   await panel.getByTestId('automation-suite-new').click();
  152 |   await panel.getByTestId('automation-suite-name').fill('Audit orders suite');
  153 |   await panel.getByTestId('automation-suite-save').click();
  154 |   await panel.getByTestId('automation-add').locator('summary').click();
  155 |   await panel.getByTestId('automation-pick-all').click();
  156 |   await panel.getByTestId('automation-add-selected').click();
  157 |   await panel.getByTestId('reg-base-url').fill(appServer.origin);
  158 |   await panel.getByTestId('reg-base-url').blur();
  159 |   appServer.clear();
  160 |   await panel.getByTestId('reg-run').click();
  161 |   await expect(panel.getByTestId('reg-summary')).toBeVisible({ timeout: 90_000 });
  162 |   facts.suite = { text: await panel.getByTestId('reg-section').innerText(), events: [...appServer.events] };
  163 |   expect(await panel.getByTestId('reg-summary').innerText()).toMatch(/1 passed/);
  164 |   expect(await panel.getByTestId('reg-summary').innerText()).not.toMatch(/[1-9]\d* (failed|flaky|skipped)/);
  165 |   await expect(panel.locator('[data-testid^="reg-status-"]')).toHaveText(['Passed']);
  166 |   expect(appServer.events).toContainEqual({ action: 'submit', value: 'saved' });
  167 |   await panel.screenshot({ path: `${ROOT}/lifecycle-suite.png`, fullPage: true });
  168 | });
  169 | 
  170 | test('audit duplicate row resilience after reorder wrapper delay and changed counter', async () => {
  171 |   facts.groundTruth = ['Edit beta only', 'Open cart'];
  172 |   await start();
  173 |   await app.locator('[data-row-id="beta"]').getByRole('button', { name: 'Edit', exact: true }).click();
  174 |   await app.getByRole('button', { name: 'Cart (1)', exact: true }).click();
  175 |   await stop(); await exportsOpen();
  176 |   for (const [i, mutation] of ['reorder-first', 'reorder-last wrapper duplicate', 'reorder-first wrapper duplicate delay'].entries()) {
  177 |     appServer.mutate(mutation);
  178 |     const text = await replay(`mutation${i + 1}`);
  179 |     expect(text).toContain('Green');
  180 |     expect(appServer.events.filter(e => e.action === 'edit')).toEqual([{ action: 'edit', value: 'beta' }]);
  181 |     expect(appServer.events).toContainEqual({ action: 'cart', value: 'opened' });
  182 |   }
  183 | });
  184 | 
  185 | test('audit action only green when business outcome fails', async () => {
  186 |   facts.groundTruth = ['Submit should save order; action-only test has no outcome assertion'];
  187 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  188 |   await expect(app.locator('#outcome')).toHaveText('Order saved');
  189 |   await stop(); await exportsOpen(); appServer.mutate('business-fail');
  190 |   const text = await replay('business-refused');
  191 |   expect(appServer.events).toContainEqual({ action: 'submit', value: 'refused' });
  192 |   facts.greenWithoutBusinessCheck = text.includes('Green');
  193 | });
  194 | 
  195 | test('audit intentionally wrong checkpoint fails in panel replay', async () => {
  196 |   facts.groundTruth = ['Actual Order saved must not satisfy expected Order LOST'];
  197 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  198 |   await checkpoint('text_equals', '#outcome', 'Order LOST');
  199 |   await stop(); await exportsOpen();
  200 |   const text = await replay('wrong-check');
  201 |   expect(text).toContain('Failed'); expect(text).toContain('Order LOST');
  202 | });
  203 | 
  204 | test('audit missing recorded target produces failure', async () => {
  205 |   facts.groundTruth = ['Submit order removed before replay; replay must fail rather than click another button'];
  206 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  207 |   await stop(); await exportsOpen(); appServer.mutate('missing');
  208 |   const text = await replay('missing-target');
  209 |   expect(text).toContain('Failed');
  210 |   expect(text).toContain('Submit order');
  211 |   expect(text).toMatch(/Timeout|locator|element|resolve/i);
  212 |   expect(text).not.toMatch(/Executable doesn't exist|browserType.launch|produced no report/);
  213 |   expect(appServer.visits.filter(v => v.path === '/').length).toBeGreaterThanOrEqual(2);
  214 |   expect(appServer.events.some(e => e.action === 'submit')).toBe(false);
  215 | });
  216 | 
  217 | test('audit form controls custom widgets and dynamic id replay', async () => {
  218 |   facts.groundTruth = { customer: 'Audit Co', reference: 'REF-AUDIT', search: 'widgets', notes: 'Local test notes', check: 'true', radio: 'express', region: 'west', draft: 'saved', icon: 'expanded', card: 'selected', rich: 'Rich audit note', modal: 'confirmed', city: 'Pune' };
  219 |   await start();
  220 |   await app.getByLabel('Customer', { exact: true }).fill('Audit Co');
  221 |   await app.getByLabel('Reference', { exact: true }).fill('REF-AUDIT');
  222 |   await app.getByPlaceholder('Search inventory').fill('widgets');
  223 |   await app.getByLabel('Notes', { exact: true }).fill('Local test notes');
  224 |   await app.getByLabel('Priority', { exact: true }).check();
  225 |   await app.getByLabel('Express', { exact: true }).check();
  226 |   await app.getByRole('combobox').selectOption('west');
  227 |   await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  228 |   await app.getByRole('button', { name: 'Expand details', exact: true }).locator('svg').click();
  229 |   await app.getByRole('button', { name: 'Select premium plan', exact: true }).click();
  230 |   await app.getByRole('textbox', { name: 'Rich note', exact: true }).fill('Rich audit note');
  231 |   await app.getByRole('button', { name: 'Open dialog', exact: true }).click();
  232 |   await app.getByRole('button', { name: 'Confirm choice', exact: true }).click();
  233 |   await app.getByRole('button', { name: 'Choose city', exact: true }).click();
  234 |   await app.getByRole('option', { name: 'Pune', exact: true }).click();
  235 |   await stop(); await exportsOpen(); appServer.mutate('dynamic');
  236 |   const text = await replay('forms');
  237 |   expect(text).toContain('Green');
  238 |   for (const [action, value] of Object.entries(facts.groundTruth as Record<string, string>)) expect(appServer.events, action).toContainEqual({ action, value });
  239 | });
  240 | 
  241 | test('audit cancel short replay before its business action', async () => {
  242 |   facts.groundTruth = ['Cancel while Submit is waiting; no order should be submitted afterwards'];
  243 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  244 |   await stop(); await exportsOpen(); appServer.mutate('slow'); appServer.clear();
  245 |   await panel.getByTestId('replay-btn').click();
  246 |   await expect(panel.getByTestId('replay-cancel-btn')).toBeVisible();
  247 |   await panel.getByTestId('replay-cancel-btn').click();
  248 |   await expect(panel.getByTestId('replay-result').or(panel.getByTestId('replay-error'))).toBeVisible({ timeout: 25_000 });
  249 |   const text = await panel.getByTestId('replay-section').innerText();
  250 |   facts.cancel = { text, events: [...appServer.events] };
> 251 |   expect(text).not.toContain('Green');
      |                    ^ Error: expect(received).not.toContain(expected) // indexOf
  252 |   expect(appServer.events).not.toContainEqual({ action: 'submit', value: 'saved' });
  253 | });
  254 | 
  255 | test('audit frame shadow modal hover date dialog upload replay', async () => {
  256 |   facts.groundTruth = ['same-origin and cross-origin frame save', 'both shadow buttons', 'hover action', 'date', 'dialog accepted', 'upload name'];
  257 |   await start();
  258 |   await app.frameLocator('iframe[title="Same origin"]').getByRole('button', { name: 'Frame save' }).click();
  259 |   await app.frameLocator('iframe[title="Other origin"]').getByRole('button', { name: 'Frame save' }).click();
  260 |   await app.getByRole('button', { name: 'Open shadow save', exact: true }).click();
  261 |   // The closed root is inaccessible to Playwright's DOM; use its real rendered button point.
  262 |   const host = (await app.locator('#closed-host').boundingBox())!;
  263 |   await app.mouse.click(host.x + 55, host.y + 20);
  264 |   await app.locator('.hover').hover();
  265 |   await app.getByRole('button', { name: 'Reveal action', exact: true }).click();
  266 |   await app.getByLabel('Ship date', { exact: true }).fill('2027-04-15');
  267 |   await app.getByLabel('Attachment', { exact: true }).setInputFiles({ name: 'audit.txt', mimeType: 'text/plain', buffer: Buffer.from('audit fixture only') });
  268 |   app.once('dialog', dialog => void dialog.accept());
  269 |   await app.getByRole('button', { name: 'Ask confirmation', exact: true }).click();
  270 |   await expect.poll(() => appServer.events.filter(e => e.action === 'closed').length).toBe(1);
  271 |   await stop(); await exportsOpen();
  272 |   const text = await replay('special-controls');
  273 |   expect(text).toContain('Green');
  274 |   expect(appServer.events.filter(e => e.action === 'frame')).toHaveLength(2);
  275 |   for (const [action,value] of [['open','saved'],['closed','saved'],['hover','revealed'],['date','2027-04-15'],['confirm','yes'],['upload','audit.txt']]) expect(appServer.events, action).toContainEqual({ action, value });
  276 | });
  277 | 
  278 | test('audit review edit reorder delete and locator alternative persistence', async () => {
  279 |   facts.groundTruth = ['Three recorded clicks; reorder, edit and delete via Review; select an alternate unique locator in All steps'];
  280 |   await start();
  281 |   await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  282 |   await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  283 |   await app.getByRole('button', { name: 'Cart (1)', exact: true }).click();
  284 |   await stop();
  285 |   await panel.getByTestId('tc-toggle-2').click();
  286 |   await panel.getByTestId('tc-action-2').fill('Submit the audit order');
  287 |   await panel.getByTestId('tc-expected-2').fill('The intended order is saved');
  288 |   await panel.getByTestId('tc-move-up-2').click();
  289 |   await expect(panel.getByTestId('tc-step-1')).toContainText('Submit the audit order');
  290 |   await panel.getByTestId('tc-toggle-3').click();
  291 |   await panel.getByTestId('tc-delete-3').click();
  292 |   await panel.getByRole('button', { name: 'Delete step', exact: true }).click();
  293 |   await expect(panel.locator('[data-testid^="tc-step-"]')).toHaveCount(2);
  294 |   await panel.reload(); await waitForPanel(panel); await panel.getByTestId('tab-review').click();
  295 |   await expect(panel.getByTestId('tc-step-1')).toContainText('Submit the audit order');
  296 |   facts.reviewAfter = await readRecording();
  297 |   await panel.getByTestId('tab-overview').click();
  298 |   await panel.getByTestId('section-steps').click();
  299 |   await panel.getByTestId('action-row-1').click();
  300 |   await panel.getByRole('button', { name: 'Highlight matches', exact: true }).click();
  301 |   await expect(panel.getByText('1 current matches. Highlighted up to 20 elements.', { exact: true })).toBeVisible();
  302 |   await panel.getByRole('combobox', { name: 'Locator alternative', exact: true }).click();
  303 |   facts.locatorAlternatives = await panel.getByRole('option').allTextContents();
  304 |   await panel.getByRole('option').filter({ hasText: 'Exact visible text' }).first().click();
  305 |   await expect(panel.getByText('Locator selection saved for export.', { exact: true })).toBeVisible();
  306 |   facts.locatorAfter = await readRecording();
  307 |   await exportsOpen();
  308 |   facts.replayAfterReviewEdits = await replay('after-review-edits');
  309 | });
  310 | 
  311 | test('audit successful live checkpoint versus failed replay and HTML report', async () => {
  312 |   facts.groundTruth = ['Live check passes, business later refuses; replay must fail; downloaded report must be distinguishable from run results'];
  313 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  314 |   await checkpoint('text_equals', '#outcome', 'Order saved');
  315 |   await stop(); await exportsOpen(); appServer.mutate('business-fail');
  316 |   expect(await replay('refused-with-check')).toContain('Failed');
  317 |   await panel.getByText('Report (.html)', { exact: true }).click();
  318 |   const html = await panel.getByTestId('export-preview').last().locator('code').innerText();
  319 |   writeFileSync(`${ROOT}/live-check-versus-replay-report.html`, html);
  320 |   const downloading = panel.waitForEvent('download');
  321 |   await panel.getByTestId('export-download-btn').click();
  322 |   const download = await downloading;
  323 |   await download.saveAs(`${ROOT}/downloaded-live-check-versus-replay-report.html`);
  324 |   facts.htmlReport = { containsFailed: /Failed/.test(html), containsReplay: /replay/i.test(html), containsLivePassed: /Passed|Pass|Checked/.test(html), htmlPath: 'live-check-versus-replay-report.html' };
  325 | });
  326 | 
```