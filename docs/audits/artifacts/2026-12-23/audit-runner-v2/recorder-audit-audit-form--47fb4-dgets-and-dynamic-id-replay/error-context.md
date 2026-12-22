# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: recorder-audit.spec.ts >> audit form controls custom widgets and dynamic id replay
- Location: e2e/recorder-audit.spec.ts:200:1

# Error details

```
Test timeout of 240000ms exceeded.
```

```
Error: locator.selectOption: Target page, context or browser has been closed
Call log:
  - waiting for getByLabel('Region', { exact: true })

```

# Test source

```ts
  109 |   facts.recordAndCheckpointMs = Date.now() - started;
  110 |   await stop();
  111 |   facts.savedMs = Date.now() - started;
  112 |   const recording = await readRecording(); facts.beforeReplay = recording;
  113 |   expect(JSON.stringify(recording.actions)).not.toContain('Save draft');
  114 |   await panel.reload(); await waitForPanel(panel);
  115 |   await exportsOpen();
  116 |   for (let i = 1; i <= 3; i++) {
  117 |     expect(await replay(`run${i}`)).toContain('Green');
  118 |     expect(appServer.events).toContainEqual({ action: 'submit', value: 'saved' });
  119 |   }
  120 |   // Click the visible label: the radio itself is intentionally screen-reader-only.
  121 |   await panel.getByText('JSON (.json)', { exact: true }).click();
  122 |   facts.exportPreview = JSON.parse(await panel.getByTestId('export-preview').locator('code').innerText());
  123 |   await panel.getByText('Playwright (.spec.ts)', { exact: true }).click();
  124 |   const spec = await panel.getByTestId('export-preview').locator('code').innerText();
  125 |   const downloadWaiting = panel.waitForEvent('download');
  126 |   await panel.getByTestId('export-download-btn').click();
  127 |   const download = await downloadWaiting;
  128 |   expect(await download.failure()).toBeNull();
  129 |   await download.saveAs(`${ROOT}/downloaded-recording.spec.ts`);
  130 |   facts.download = { filename: download.suggestedFilename(), completed: true };
  131 |   const dir = resolve('.replay-tmp/audit-downloaded-export'); mkdirSync(dir, { recursive: true });
  132 |   writeFileSync(`${dir}/exported.spec.ts`, spec);
  133 |   writeFileSync(`${dir}/playwright.config.ts`, `import {defineConfig} from '@playwright/test'; export default defineConfig({testDir:'.',retries:0,use:{headless:true}});`);
  134 |   appServer.clear();
  135 |   const exported = await promisify(execFile)(process.execPath, [resolve('node_modules/@playwright/test/cli.js'), 'test', '-c', `${dir}/playwright.config.ts`, '--reporter=json'], { timeout: 90_000 });
  136 |   facts.exportRun = JSON.parse(exported.stdout);
  137 |   expect(appServer.events).toContainEqual({ action: 'submit', value: 'saved' });
  138 |   await panel.getByTestId('tab-review').click();
  139 |   await panel.getByRole('textbox', { name: 'Summary', exact: true }).fill('Audit customer submits an order');
  140 |   await panel.getByTestId('tc-author-checked').check();
  141 |   await panel.getByTestId('tc-author').fill('Audit Author');
  142 |   await panel.getByTestId('tc-submit').click();
  143 |   await panel.getByRole('checkbox', { name: 'I compared the expected results with the spec.' }).check();
  144 |   await panel.getByRole('textbox', { name: 'Authorized tester name' }).fill('Audit Reviewer');
  145 |   await panel.getByRole('button', { name: 'Authorize', exact: true }).click();
  146 |   await panel.getByTestId('tab-repository').click();
  147 |   await panel.getByTestId('repo-tab-automation').click();
  148 |   await panel.getByTestId('automation-suite-new').click();
  149 |   await panel.getByTestId('automation-suite-name').fill('Audit orders suite');
  150 |   await panel.getByTestId('automation-suite-save').click();
  151 |   await panel.getByTestId('automation-add').locator('summary').click();
  152 |   await panel.getByTestId('automation-pick-all').click();
  153 |   await panel.getByTestId('automation-add-selected').click();
  154 |   await panel.getByTestId('reg-base-url').fill(appServer.origin);
  155 |   await panel.getByTestId('reg-base-url').blur();
  156 |   appServer.clear();
  157 |   await panel.getByTestId('reg-run').click();
  158 |   await expect(panel.getByTestId('reg-summary')).toBeVisible({ timeout: 90_000 });
  159 |   facts.suite = { text: await panel.getByTestId('reg-section').innerText(), events: [...appServer.events] };
  160 |   expect(await panel.getByTestId('reg-summary').innerText()).toMatch(/1 passed/);
  161 |   expect(await panel.getByTestId('reg-summary').innerText()).not.toMatch(/[1-9]\d* (failed|flaky|skipped)/);
  162 |   await expect(panel.locator('[data-testid^="reg-status-"]')).toHaveText(['Passed']);
  163 |   expect(appServer.events).toContainEqual({ action: 'submit', value: 'saved' });
  164 |   await panel.screenshot({ path: `${ROOT}/lifecycle-suite.png`, fullPage: true });
  165 | });
  166 | 
  167 | test('audit duplicate row resilience after reorder wrapper delay and changed counter', async () => {
  168 |   facts.groundTruth = ['Edit beta only', 'Open cart'];
  169 |   await start();
  170 |   await app.locator('[data-row-id="beta"]').getByRole('button', { name: 'Edit', exact: true }).click();
  171 |   await app.getByRole('button', { name: 'Cart (1)', exact: true }).click();
  172 |   await stop(); await exportsOpen();
  173 |   for (const [i, mutation] of ['reorder-first', 'reorder-last wrapper duplicate', 'reorder-first wrapper duplicate delay'].entries()) {
  174 |     appServer.mutate(mutation);
  175 |     const text = await replay(`mutation${i + 1}`);
  176 |     expect(text).toContain('Green');
  177 |     expect(appServer.events.filter(e => e.action === 'edit')).toEqual([{ action: 'edit', value: 'beta' }]);
  178 |     expect(appServer.events).toContainEqual({ action: 'cart', value: 'opened' });
  179 |   }
  180 | });
  181 | 
  182 | test('audit action only green when business outcome fails', async () => {
  183 |   facts.groundTruth = ['Submit should save order; action-only test has no outcome assertion'];
  184 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  185 |   await expect(app.locator('#outcome')).toHaveText('Order saved');
  186 |   await stop(); await exportsOpen(); appServer.mutate('business-fail');
  187 |   const text = await replay('business-refused');
  188 |   expect(appServer.events).toContainEqual({ action: 'submit', value: 'refused' });
  189 |   facts.greenWithoutBusinessCheck = text.includes('Green');
  190 | });
  191 | 
  192 | test('audit intentionally wrong checkpoint fails in panel replay', async () => {
  193 |   facts.groundTruth = ['Actual Order saved must not satisfy expected Order LOST'];
  194 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  195 |   await checkpoint('text_equals', '#outcome', 'Order LOST');
  196 |   await stop(); await exportsOpen();
  197 |   const text = await replay('wrong-check');
  198 |   expect(text).toContain('Failed'); expect(text).toContain('Order LOST');
  199 | });
  200 | 
  201 | test('audit missing recorded target produces failure', async () => {
  202 |   facts.groundTruth = ['Submit order removed before replay; replay must fail rather than click another button'];
  203 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  204 |   await stop(); await exportsOpen(); appServer.mutate('missing');
  205 |   const text = await replay('missing-target');
  206 |   expect(text).toContain('Failed');
  207 |   expect(text).toContain('Submit order');
  208 |   expect(text).toMatch(/Timeout|locator|element|resolve/i);
> 209 |   expect(text).not.toMatch(/Executable doesn't exist|browserType.launch|produced no report/);
      |                                                   ^ Error: locator.selectOption: Target page, context or browser has been closed
  210 |   expect(appServer.visits.filter(v => v.path === '/').length).toBeGreaterThanOrEqual(2);
  211 |   expect(appServer.events.some(e => e.action === 'submit')).toBe(false);
  212 | });
  213 | 
  214 | test('audit form controls custom widgets and dynamic id replay', async () => {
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
```