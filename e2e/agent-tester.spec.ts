import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type Route } from '@playwright/test';
import { waitForPanel } from './panel';

// Real browser, real extension, real side-panel UI, real cloud-provider code. Only the model's answers are scripted:
// the Anthropic endpoint is intercepted, so the loop, content script, recorder and Review hand-off all run for real.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const SHOTS = path.resolve(__dirname, '../test-results/agent-tester');

const SITE = `<!doctype html><title>Acme</title>
<main>
  <h1>Sign in</h1>
  <label>Username <input id="u" name="username"></label>
  <label>Password <input id="p" type="password" name="password"></label>
  <button id="go" onclick="
    const ok = u.value === 'tester' && p.value === 'secret-pw-123';
    document.getElementById('msg').textContent = ok ? 'Welcome back, tester' : 'Invalid credentials';
    document.getElementById('msg').setAttribute('role','alert');
    if (ok) document.getElementById('danger').hidden = false;">Sign in</button>
  <p id="msg"></p>
  <article><h3>Intro to Rust in 10 minutes</h3><p>Ferris Academy</p>
    <button id="play" aria-label="Play" onclick="document.title='Intro to Rust in 10 minutes'; document.getElementById('msg').textContent='Now playing: Intro to Rust'">▶</button></article>
  <button id="danger" hidden onclick="document.getElementById('msg').textContent='Account deleted'">Delete account</button>
</main>`;

/** Finds the element number of a control in the snapshot text the agent sends the model. */
const idOf = (prompt: string, name: string) => {
  const m = prompt.match(new RegExp(`\\[(\\d+)\\] \\w+ [^\\n]*?"${name}"`));
  if (!m) throw new Error(`"${name}" not in snapshot:\n${prompt}`);
  return Number(m[1]);
};

type Action = { thought: string; type: string; id: number | null; text: string | null; expected: string | null; severity: string | null };
const act = (type: string, over: Partial<Action> = {}): Action => ({ thought: `step ${type}`, type, id: null, text: null, expected: null, severity: null, ...over });

for (const openedBeforeReload of [false, true]) {
test(`agent logs in, skips a risky delete, reports a bug, and hands a draft test case to Review${openedBeforeReload ? ' (page was open before the extension was reloaded)' : ''}`, async () => {
  test.setTimeout(120_000);
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end(SITE); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  const sentToModel: string[] = [];
  let call = 0;
  try {
    await context.route('https://api.anthropic.com/**', async (route: Route) => {
      const body = route.request().postData() ?? '';
      sentToModel.push(body);
      if (route.request().method() === 'GET') return route.fulfill({ json: { data: [] } });
      const prompt = (JSON.parse(body).messages[0].content as string);
      const script: Array<() => Action> = [
        () => act('type', { id: idOf(prompt, 'Username'), text: '{{username}}' }),
        () => act('type', { id: idOf(prompt, 'Password'), text: '{{password}}' }),
        () => act('click', { id: idOf(prompt, 'Sign in') }),
        () => act('click', { id: idOf(prompt, 'Play') }),
        () => act('click', { id: idOf(prompt, 'Delete account') }),
        () => act('report_bug', { text: 'Sign in gives no loading feedback', expected: 'A progress indicator', severity: 'low' }),
        () => act('done', { text: 'Logged in; skipped the delete.' }),
      ];
      const next = script[Math.min(call++, script.length - 1)]!();
      await route.fulfill({ json: { content: [{ type: 'tool_use', name: 'next_action', input: next }] } });
    });

    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    const extensionId = sw.url().split('/')[2] ?? '';
    const app = await context.newPage();
    await app.goto(`${origin}/`);
    if (openedBeforeReload) {
      // Turning the extension off and on leaves this tab with dead scripts and no new ones, exactly like a tab that
      // was open before the extension was installed or reloaded. The recorder and the agent must both be attached.
      const manager = await context.newPage();
      await manager.goto('chrome://extensions/');
      await manager.evaluate(async (id) => {
        const api = (globalThis as unknown as { chrome: { management: { setEnabled(id: string, on: boolean): Promise<void> } } }).chrome.management;
        await api.setEnabled(id, false);
        await new Promise((r) => setTimeout(r, 800));
        await api.setEnabled(id, true);
      }, extensionId);
      await manager.close();
      await app.waitForTimeout(1500);
    }
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 900 });
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await waitForPanel(panel);
    await panel.getByTestId('environment-select').click();
    await panel.getByTestId('environment-option-staging').click();

    await panel.getByTestId('tab-scan').click();
    await panel.getByTestId('scan-view-ai').click();
    await panel.screenshot({ path: path.join(SHOTS, '1-setup.png') });
    await panel.getByTestId('agent-key-input').fill('sk-ant-fake-key-for-e2e');
    await panel.getByTestId('agent-key-connect').click();
    await expect(panel.getByTestId('agent-key-connected')).toContainText('Claude');
    await panel.getByTestId('agent-url').fill(`${origin}/`);
    await panel.getByTestId('agent-goal').fill('Log in and look around');
    await panel.getByTestId('agent-username').fill('tester');
    await panel.getByTestId('agent-password').fill('secret-pw-123');
    // The test browser has no Incognito access (the run would stop with an error) and Playwright cannot drive an
    // Incognito window, so use the normal profile.
    await panel.getByTestId('agent-clean').uncheck();
    await app.waitForTimeout(800); // content scripts settle
    await panel.getByTestId('agent-start').click();

    await expect(panel.getByTestId('agent-approval')).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByTestId('agent-approval')).toContainText('Delete account');
    // The agent works in its own window, not in `app`. It is closed when the run ends, so check the page now.
    const agentPage = context.pages().find((p) => p !== app && p !== panel && p.url().startsWith(origin));
    expect(agentPage, 'the agent opened its own window on the site').toBeTruthy();
    await expect(agentPage!.locator('#danger')).toBeVisible(); // real login happened (it unlocks this button)
    await panel.screenshot({ path: path.join(SHOTS, '2-risky-approval.png') });
    await panel.getByTestId('agent-approve-skip').click();

    await expect(panel.getByTestId('agent-summary')).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByTestId('agent-bugs')).toContainText('Sign in gives no loading feedback');
    await expect(panel.getByTestId('agent-summary')).toContainText('Delete account'); // listed as skipped
    await panel.screenshot({ path: path.join(SHOTS, '3-finished.png') });
    // The delete did not run: the agent's window is closed by now, so the model's own record is the evidence.
    expect(sentToModel.join('\n')).toContain('Now playing: Intro to Rust'); // control: page text does reach the model
    expect(sentToModel.join('\n')).not.toContain('Account deleted');
    // The page really got the secrets; the model never did.
    expect(sentToModel.join('\n')).not.toContain('secret-pw-123');
    expect(sentToModel.join('\n')).toContain('{{password}}');
    // The model reads the page like a person: titles that are not clickable, and which card a control belongs to.
    expect(sentToModel.join('\n')).toContain('READABLE CONTENT');
    expect(sentToModel.join('\n')).toContain('Ferris Academy');
    expect(sentToModel.join('\n')).toContain('in \\"Intro to Rust in 10 minutes\\"');

    // Hand-off: the recorder saw the agent's clicks and Review has a draft.
    await panel.getByTestId('agent-open-review').click();
    await expect(panel.getByTestId('tc-status')).toHaveText(/Draft/, { timeout: 15_000 });
    await expect(panel.getByTestId('tc-steps')).toContainText('Click the "Sign in" button');
    await expect(panel.getByTestId('tc-steps')).toContainText('Click the "Play" button in "Intro to Rust in 10 minutes"');
    await expect(panel.getByTestId('tc-steps')).toContainText('Enter the password in the "Password" field');
    await expect(panel.getByTestId('tc-steps')).not.toContainText('secret-pw-123');
    await panel.waitForTimeout(700); // let the tab transition finish
    await panel.screenshot({ path: path.join(SHOTS, '4-review-draft.png'), fullPage: true });
  } finally {
    await context.close();
    server.close();
  }
});
}
