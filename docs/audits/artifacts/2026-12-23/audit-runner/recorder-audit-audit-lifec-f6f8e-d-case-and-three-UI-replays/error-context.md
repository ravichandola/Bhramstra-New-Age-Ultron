# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: recorder-audit.spec.ts >> audit lifecycle checkpoints saved case and three UI replays
- Location: e2e/recorder-audit.spec.ts:92:1

# Error details

```
Error: locator.check: Clicking the checkbox did not change its state
Call log:
  - waiting for getByRole('radio', { name: 'JSON (.json)', exact: true })
    - locator resolved to <input name=":rc:" type="radio" value="json" class="peer sr-only"/>
  - attempting click action
    - scrolling into view if needed
    - done scrolling
    - forcing action
    - performing click action
    - click action done
    - waiting for scheduled navigations to finish
    - navigations have finished

```

# Test source

```ts
  17  | let started = 0;
  18  | let facts: Record<string, unknown>;
  19  | 
  20  | async function readRecording() {
  21  |   return panel.evaluate(async () => {
  22  |     const db = await new Promise<IDBDatabase>((resolve, reject) => { const req = indexedDB.open('bhramastra_panel_db'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  23  |     const all = (table: string) => new Promise<unknown[]>((resolve, reject) => { const r = db.transaction(table).objectStore(table).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  24  |     const data = { sessions: await all('sessions'), actions: await all('actions'), checkpoints: await all('checkpoints'), testCases: await all('testCases') };
  25  |     db.close(); return data;
  26  |   });
  27  | }
  28  | async function start() {
  29  |   await app.bringToFront();
  30  |   await panel.getByTestId('environment-select').click();
  31  |   await panel.getByTestId('environment-option-staging').click();
  32  |   await panel.getByTestId('start-recording-btn').click();
  33  |   await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
  34  | }
  35  | async function stop() {
  36  |   await panel.getByTestId('stop-btn').click();
  37  |   await expect(panel.getByTestId('tc-card').first()).toBeVisible();
  38  | }
  39  | async function exportsOpen() {
  40  |   await panel.getByTestId('tab-export').click();
  41  |   if (!(await panel.getByTestId('replay-btn').isVisible())) await panel.getByTestId('export-functional-toggle').click();
  42  |   await expect(panel.getByTestId('replay-btn')).toBeVisible();
  43  | }
  44  | async function checkpoint(kind: string, selector: string, expected?: string) {
  45  |   await panel.getByTestId('toggle-add-checkpoint').click();
  46  |   await panel.getByTestId('cp-kind-select').click();
  47  |   await panel.getByTestId(`cp-kind-select-option-${kind}`).click();
  48  |   await panel.getByTestId('pick-element-btn').click();
  49  |   await app.locator(selector).click();
  50  |   if (expected !== undefined) await panel.getByTestId('cp-expected-input').fill(expected);
  51  |   await panel.getByTestId('submit-checkpoint-btn').click();
  52  |   await expect(panel.getByTestId('checkpoint-form')).toHaveCount(0);
  53  | }
  54  | async function replay(name: string) {
  55  |   appServer.clear();
  56  |   await panel.getByTestId('replay-btn').click();
  57  |   await expect(panel.getByTestId('replay-result').or(panel.getByTestId('replay-error'))).toBeVisible({ timeout: 150_000 });
  58  |   const text = await panel.getByTestId('replay-section').innerText();
  59  |   facts[name] = { text, events: [...appServer.events] };
  60  |   await panel.screenshot({ path: `${ROOT}/${test.info().title.replace(/\W+/g, '-')}-${name}.png`, fullPage: true });
  61  |   return text;
  62  | }
  63  | 
  64  | test.beforeEach(async () => {
  65  |   mkdirSync(ROOT, { recursive: true });
  66  |   started = Date.now(); facts = {};
  67  |   appServer = await recorderFixture();
  68  |   const runRoot = `${ROOT}/${test.info().title.replace(/\W+/g, '-')}`;
  69  |   companion = await startScanCompanionServer({ port: 0, pairingToken: 'disposable-audit-pairing', headless: true, runsDir: `${runRoot}/runs`, authDir: `${runRoot}/auth`, allowedOriginsFile: `${runRoot}/allowed-origins.json` });
  70  |   context = await chromium.launchPersistentContext('', { headless: false, reducedMotion: 'reduce', args: [`--disable-extensions-except=${resolve('dist')}`, `--load-extension=${resolve('dist')}`] });
  71  |   const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  72  |   const id = worker.url().split('/')[2];
  73  |   app = await context.newPage(); await app.goto(`${appServer.origin}/`);
  74  |   panel = await context.newPage(); await panel.setViewportSize({ width: 440, height: 960 });
  75  |   await panel.goto(`chrome-extension://${id}/sidepanel.html`); await waitForPanel(panel);
  76  |   // Disposable connection setup only; no recordings, actions, checkpoints or results are injected.
  77  |   await panel.evaluate(async baseUrl => chrome.storage.local.set({ 'bhramastra:scanCompanionSettings': { baseUrl, pairingToken: 'disposable-audit-pairing' } }), companion.baseUrl);
  78  |   facts.environment = { browser: context.browser()?.version(), fixture: appServer.origin, companion: await (await fetch(`${companion.baseUrl}/v1/health`)).json() };
  79  | });
  80  | test.afterEach(async ({}, info) => {
  81  |   const stem = info.title.replace(/\W+/g, '-');
  82  |   if (panel && !panel.isClosed()) {
  83  |     facts.recording = await readRecording().catch(e => ({ error: String(e) }));
  84  |     facts.panelText = await panel.locator('body').innerText().catch(() => '');
  85  |     await panel.screenshot({ path: `${ROOT}/${stem}-final.png`, fullPage: true }).catch(() => {});
  86  |   }
  87  |   facts.result = { status: info.status, expectedStatus: info.expectedStatus, durationMs: Date.now() - started, errors: info.errors.map(e => e.message) };
  88  |   writeFileSync(`${ROOT}/${stem}.json`, JSON.stringify(facts, null, 2));
  89  |   await context?.close(); await companion?.close(); await appServer?.close();
  90  | });
  91  | 
  92  | test('audit lifecycle checkpoints saved case and three UI replays', async () => {
  93  |   facts.groundTruth = ['Customer = Audit Co', 'Submit order', 'status = Order saved', 'Finish order enabled'];
  94  |   await start();
  95  |   await app.getByLabel('Customer', { exact: true }).fill('Audit Co');
  96  |   await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  97  |   await expect(app.locator('#outcome')).toHaveText('Order saved');
  98  |   await expect(app.locator('#finish')).toBeEnabled();
  99  |   await panel.getByTestId('pause-btn').click();
  100 |   await expect(panel.getByTestId('status-pill')).toHaveText('Paused');
  101 |   await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  102 |   await panel.getByTestId('resume-btn').click();
  103 |   await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
  104 |   await checkpoint('text_equals', '#outcome', 'Order saved');
  105 |   await checkpoint('enabled', '#finish');
  106 |   facts.recordAndCheckpointMs = Date.now() - started;
  107 |   await stop();
  108 |   facts.savedMs = Date.now() - started;
  109 |   const recording = await readRecording(); facts.beforeReplay = recording;
  110 |   expect(JSON.stringify(recording.actions)).not.toContain('Save draft');
  111 |   await panel.reload(); await waitForPanel(panel);
  112 |   await exportsOpen();
  113 |   for (let i = 1; i <= 3; i++) {
  114 |     expect(await replay(`run${i}`)).toContain('Green');
  115 |     expect(appServer.events).toContainEqual({ action: 'submit', value: 'saved' });
  116 |   }
> 117 |   await panel.getByRole('radio', { name: 'JSON (.json)', exact: true }).check({ force: true });
      |                                                                         ^ Error: locator.check: Clicking the checkbox did not change its state
  118 |   const json = await panel.getByTestId('export-preview').innerText();
  119 |   facts.exportPreview = json;
  120 | });
  121 | 
  122 | test('audit duplicate row resilience after reorder wrapper delay and changed counter', async () => {
  123 |   facts.groundTruth = ['Edit beta only', 'Open cart'];
  124 |   await start();
  125 |   await app.locator('[data-row-id="beta"]').getByRole('button', { name: 'Edit', exact: true }).click();
  126 |   await app.getByRole('button', { name: 'Cart (1)', exact: true }).click();
  127 |   await stop(); await exportsOpen();
  128 |   for (const [i, mutation] of ['reorder', 'reorder wrapper duplicate', 'reorder wrapper duplicate delay'].entries()) {
  129 |     appServer.mutate(mutation);
  130 |     const text = await replay(`mutation${i + 1}`);
  131 |     expect(text).toContain('Green');
  132 |     expect(appServer.events.filter(e => e.action === 'edit')).toEqual([{ action: 'edit', value: 'beta' }]);
  133 |     expect(appServer.events).toContainEqual({ action: 'cart', value: 'opened' });
  134 |   }
  135 | });
  136 | 
  137 | test('audit action only green when business outcome fails', async () => {
  138 |   facts.groundTruth = ['Submit should save order; action-only test has no outcome assertion'];
  139 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  140 |   await expect(app.locator('#outcome')).toHaveText('Order saved');
  141 |   await stop(); await exportsOpen(); appServer.mutate('business-fail');
  142 |   const text = await replay('business-refused');
  143 |   expect(appServer.events).toContainEqual({ action: 'submit', value: 'refused' });
  144 |   facts.greenWithoutBusinessCheck = text.includes('Green');
  145 | });
  146 | 
  147 | test('audit intentionally wrong checkpoint fails in panel replay', async () => {
  148 |   facts.groundTruth = ['Actual Order saved must not satisfy expected Order LOST'];
  149 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  150 |   await checkpoint('text_equals', '#outcome', 'Order LOST');
  151 |   await stop(); await exportsOpen();
  152 |   const text = await replay('wrong-check');
  153 |   expect(text).toContain('Failed'); expect(text).toContain('Order LOST');
  154 | });
  155 | 
  156 | test('audit missing recorded target produces failure', async () => {
  157 |   facts.groundTruth = ['Submit order removed before replay; replay must fail rather than click another button'];
  158 |   await start(); await app.getByRole('button', { name: 'Submit order', exact: true }).click();
  159 |   await stop(); await exportsOpen(); appServer.mutate('missing');
  160 |   const text = await replay('missing-target');
  161 |   expect(text).toContain('Failed');
  162 |   expect(appServer.events.some(e => e.action === 'submit')).toBe(false);
  163 | });
  164 | 
  165 | test('audit form controls custom widgets and dynamic id replay', async () => {
  166 |   facts.groundTruth = { customer: 'Audit Co', reference: 'REF-AUDIT', search: 'widgets', notes: 'Local test notes', check: 'true', radio: 'express', region: 'west', draft: 'saved', icon: 'expanded', card: 'selected', rich: 'Rich audit note', modal: 'confirmed', city: 'Pune' };
  167 |   await start();
  168 |   await app.getByLabel('Customer', { exact: true }).fill('Audit Co');
  169 |   await app.getByLabel('Reference', { exact: true }).fill('REF-AUDIT');
  170 |   await app.getByPlaceholder('Search inventory').fill('widgets');
  171 |   await app.getByLabel('Notes', { exact: true }).fill('Local test notes');
  172 |   await app.getByLabel('Priority', { exact: true }).check();
  173 |   await app.getByLabel('Express', { exact: true }).check();
  174 |   await app.getByLabel('Region', { exact: true }).selectOption('west');
  175 |   await app.getByRole('button', { name: 'Save draft', exact: true }).click();
  176 |   await app.getByRole('button', { name: 'Expand details', exact: true }).locator('svg').click();
  177 |   await app.getByRole('button', { name: 'Select premium plan', exact: true }).click();
  178 |   await app.getByRole('textbox', { name: 'Rich note', exact: true }).fill('Rich audit note');
  179 |   await app.getByRole('button', { name: 'Open dialog', exact: true }).click();
  180 |   await app.getByRole('button', { name: 'Confirm choice', exact: true }).click();
  181 |   await app.getByRole('button', { name: 'Choose city', exact: true }).click();
  182 |   await app.getByRole('option', { name: 'Pune', exact: true }).click();
  183 |   await stop(); await exportsOpen(); appServer.mutate('dynamic');
  184 |   const text = await replay('forms');
  185 |   expect(text).toContain('Green');
  186 |   for (const [action, value] of Object.entries(facts.groundTruth as Record<string, string>)) expect(appServer.events, action).toContainEqual({ action, value });
  187 | });
  188 | 
```