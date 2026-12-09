import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import type { diffSnapshots, takeSnapshot } from '../src/content/outcome';

// Runs the production snapshot code in real Chromium, where layout exists (jsdom has none).
test.use({ headless: true });

let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    stdin: { contents: "export { takeSnapshot, diffSnapshots, stableSelector } from './src/content/outcome';", resolveDir: process.cwd() },
    bundle: true, write: false, format: 'iife', globalName: 'Outcome', platform: 'browser',
  });
  bundle = result.outputFiles[0]!.text;
});

type Api = { takeSnapshot: typeof takeSnapshot; diffSnapshots: typeof diffSnapshots };

async function observe(page: Page, act: string) {
  await page.addScriptTag({ content: bundle });
  return page.evaluate(async (actSource) => {
    const api = (window as unknown as { Outcome: Api }).Outcome;
    const before = api.takeSnapshot();
    // eslint-disable-next-line no-new-func
    await new Function(`return (async () => { ${actSource} })()`)();
    return api.diffSnapshots(before, api.takeSnapshot());
  }, act);
}

const PAGE = `
  <h1>Orders</h1>
  <table data-testid="orders"><caption>Orders</caption><tbody><tr><td>1</td></tr><tr><td>2</td></tr></tbody></table>
  <ul><li>a</li><li>b</li></ul>
  <div id="hidden" role="dialog" style="display:none">Hidden dialog</div>`;

test('sees a dialog that really appears, not one that stays display:none', async ({ page }) => {
  await page.setContent(PAGE);
  const outcome = await observe(page, `
    const d = document.createElement('div'); d.setAttribute('role','dialog'); d.setAttribute('data-testid','confirm');
    d.textContent = 'Confirm order'; document.body.append(d);`);
  expect(outcome?.appeared).toEqual([{ role: 'dialog', text: 'Confirm order', selector: '[data-testid="confirm"]' }]);
});

test('counts rows and prefers a test id over a positional path', async ({ page }) => {
  await page.setContent(PAGE);
  const outcome = await observe(page, `
    const tr = document.createElement('tr'); tr.innerHTML = '<td>3</td>';
    document.querySelector('[data-testid=orders] tbody').append(tr);`);
  expect(outcome?.countChanged).toEqual([
    { text: 'Orders', selector: '[data-testid="orders"] tbody tr', from: 2, to: 3 },
  ]);
});

test('flags a list with no stable handle as fragile', async ({ page }) => {
  await page.setContent(PAGE);
  const outcome = await observe(page, `document.querySelector('ul').append(document.createElement('li')); document.querySelector('ul li:last-child').textContent='c';`);
  expect(outcome?.countChanged?.[0]).toMatchObject({ from: 2, to: 3, fragile: true });
});

test('reports nothing when only hidden things change', async ({ page }) => {
  await page.setContent(PAGE);
  expect(await observe(page, `document.getElementById('hidden').textContent = 'Still hidden';`)).toBeNull();
});

test('works inside a cross-origin-style iframe document', async ({ page }) => {
  await page.setContent(`${PAGE}<iframe id="f" srcdoc="<div role='alert' id='a' style='display:none'>Saved</div>"></iframe>`);
  const frame = page.frameLocator('#f');
  await expect(frame.locator('#a')).toBeHidden();
  const f = page.frames().find((x) => x !== page.mainFrame())!;
  await f.addScriptTag({ content: bundle });
  const outcome = await f.evaluate(() => {
    const api = (window as unknown as { Outcome: Api }).Outcome;
    const before = api.takeSnapshot();
    (document.getElementById('a') as HTMLElement).style.display = 'block';
    return api.diffSnapshots(before, api.takeSnapshot());
  });
  expect(outcome?.appeared).toEqual([{ role: 'alert', text: 'Saved', selector: '#a' }]);
});

test('ignores the Next.js route announcer', async ({ page }) => {
  await page.setContent(PAGE);
  expect(await observe(page, `
    const a = document.createElement('p'); a.id = '__next-route-announcer__'; a.setAttribute('aria-live','assertive'); a.setAttribute('role','alert');
    a.textContent = 'Watch The Avengers'; document.body.append(a);`)).toBeNull();
});
