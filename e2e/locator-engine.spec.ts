import { test, expect, type Page, type Frame } from '@playwright/test';
import { build } from 'esbuild';
import { captureLocator } from '../src/locators/engine';
import { renderLocator } from '../src/locators/playwright';
import type { LocatorPlan } from '../src/locators/types';

test.use({ headless: true });
let bundle: string;
test.beforeAll(async () => {
  const result = await build({ stdin: { contents: "export { captureLocator } from './src/locators/engine';", resolveDir: process.cwd() }, bundle: true, write: false, format: 'iife', globalName: 'LocatorEngine', platform: 'browser' });
  bundle = result.outputFiles[0]!.text;
});
async function capture(frame: Page | Frame, selector: string): Promise<LocatorPlan> {
  await frame.addScriptTag({ content: bundle });
  return frame.evaluate((selector) => {
    const api = (window as unknown as { LocatorEngine: { captureLocator: typeof captureLocator } }).LocatorEngine;
    const el = document.querySelector(selector)!;
    return api.captureLocator(el, 'fixture-document');
  }, selector);
}
async function replay(page: Page, plan: LocatorPlan, method = 'click', value?: string) {
  const resolved = renderLocator(plan);
  expect(resolved.review).toBeUndefined();
  // Execute the exact locator expression emitted by the production serializer.
  await new Function('page', 'value', `return ${resolved.expression}.${method}(value);`)(page, value);
}

test('replays scoped duplicate buttons after row reorder without selecting a sibling', async ({ page }) => {
  await page.setContent('<div data-row-id="one"><button data-testid="edit">Edit</button></div><div data-row-id="two"><div id="target" role="button" tabindex="0">Edit</div></div>');
  const plan = await capture(page, '#target');
  expect(plan.candidates.find((c) => c.reason === 'Exact role and accessible name')?.matchCount).toBe(2);
  await page.evaluate(() => {
    const target = document.querySelector('#target')!;
    target.addEventListener('click', () => target.setAttribute('data-clicked', 'yes'));
    document.body.prepend(document.querySelector('[data-row-id="two"]')!);
  });
  await replay(page, plan);
  await expect(page.locator('#target')).toHaveAttribute('data-clicked', 'yes');
});

test('replays aria-labelledby, wrapping labels, exact names and quoted test IDs', async ({ page }) => {
  await page.setContent('<span id="label">Customer email</span><input aria-labelledby="label"><label>Account password<input type="password"></label><button>Save changes</button><button id="save">Save</button><button id="quoted">Quoted</button>');
  await page.locator('#quoted').evaluate((el) => el.setAttribute('data-testid', 'say"hello\\world'));
  const email = await capture(page, 'input[aria-labelledby]');
  await replay(page, email, 'fill', 'hello@example.com');
  await expect(page.locator('input[aria-labelledby]')).toHaveValue('hello@example.com');
  const password = await capture(page, 'input[type=password]');
  await replay(page, password, 'fill', 'fixture-only');
  await expect(page.locator('input[type=password]')).toHaveValue('fixture-only');
  await replay(page, await capture(page, '#save'));
  await replay(page, await capture(page, '#quoted'));
});

test('replays open shadow root locators with duplicate controls', async ({ page }) => {
  await page.setContent('<div id="first"></div><div id="second"></div>');
  await page.evaluate(() => {
    for (const id of ['first', 'second']) {
      const host = document.getElementById(id)!;
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = '<button>Continue</button>';
      root.querySelector('button')!.onclick = () => host.setAttribute('data-clicked', 'yes');
    }
  });
  await page.addScriptTag({ content: bundle });
  const plan = await page.evaluate(() => (window as unknown as { LocatorEngine: { captureLocator: typeof captureLocator } }).LocatorEngine.captureLocator(document.querySelector('#second')!.shadowRoot!.querySelector('button')!, 'fixture-document'));
  await replay(page, plan);
  await expect(page.locator('#second')).toHaveAttribute('data-clicked', 'yes');
  await expect(page.locator('#first')).not.toHaveAttribute('data-clicked', 'yes');
});

test('replays a complete nested same-origin frame chain', async ({ page }) => {
  await page.setContent('<iframe id="outer"></iframe>');
  const outer = await page.locator('#outer').elementHandle();
  const outerFrame = (await outer!.contentFrame())!;
  await outerFrame.setContent('<iframe id="inner"></iframe>');
  const inner = await outerFrame.locator('#inner').elementHandle();
  const frame = (await inner!.contentFrame())!;
  await frame.setContent('<button id="pay">Confirm</button>');
  const plan = await capture(frame, '#pay');
  expect(plan.frames).toHaveLength(2);
  await replay(page, plan);
});

test('finds a field inside cross-origin payment frames (two frames of the same provider) and refuses ambiguous export', async ({ page }) => {
  // Like Stripe or Razorpay card fields: two iframes from the provider's origin, one per field, with no usable name.
  await page.route('https://pay.test/**', (route) => route.fulfill({ body: `<input aria-label="${route.request().url().includes('cvc') ? 'CVC' : 'Card number'}">`, contentType: 'text/html' }));
  await page.route('https://pay.test:8443/**', (route) => route.fulfill({ body: '<p>another port</p>', contentType: 'text/html' }));
  await page.setContent('<iframe src="https://pay.test:8443/x"></iframe><iframe name="__privateFrame1" src="https://pay.test/number"></iframe><iframe src="https://other.test/x"></iframe><iframe name="__privateFrame2" src="https://pay.test/cvc"></iframe>');
  await page.route('https://other.test/**', (route) => route.fulfill({ body: '<p>ad</p>', contentType: 'text/html' }));
  const cvcFrame = page.frames().find((f) => f.url().includes('/cvc'))!;
  await cvcFrame.waitForSelector('input');
  const plan = await capture(cvcFrame, 'input');
  expect(plan.frames).toEqual(['iframe:is([src="https://pay.test"], [src^="https://pay.test/"], [src^="https://pay.test?"], [src^="https://pay.test#"]) >> nth=1']);
  expect(renderLocator(plan).review).toBeUndefined();
  await replay(page, plan, 'fill', '123');
  await expect(page.frameLocator('iframe >> nth=3').getByLabel('CVC')).toHaveValue('123');
  plan.candidates = plan.candidates.map((c) => ({ ...c, matchCount: 2 }));
  expect(renderLocator(plan).review).toContain('2 elements');
  expect(renderLocator(plan).expression).not.toContain('.first()');
});

test('prefers a stable locator over a generated id or text that holds record data', async ({ page }) => {
  // The id and test id are regenerated per load; the button text holds an order number.
  await page.setContent('<form aria-label="Checkout"><button id="btn-83fj2" data-testid="pay-a8Fj2x" name="pay">Pay order 48213</button></form><a id="row-ab12cd" href="#">Order 48213</a>');
  const pay = await capture(page, 'button');
  const selected = pay.candidates.find((c) => c.id === pay.selectedId)!;
  expect(selected.steps).toEqual([{ kind: 'css', value: 'button[name="pay"]' }]);
  expect(pay.candidates.some((c) => c.steps.some((s) => s.kind === 'css' && s.value.includes('btn-83fj2')))).toBe(false);
  expect(pay.candidates.find((c) => c.steps[0]?.kind === 'testId')?.fragile).toBe(true);
  // Nothing stable at all: the data-dependent choice is kept but flagged with its reason.
  const link = await capture(page, 'a');
  const chosen = link.candidates.find((c) => c.id === link.selectedId)!;
  expect(chosen.fragile).toBe(true);
});
