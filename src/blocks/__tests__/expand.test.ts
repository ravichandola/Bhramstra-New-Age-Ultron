import { describe, expect, it } from 'vitest';
import { buildRegressionSpec } from '../../regression/spec';
import { planTestCase } from '../../testcase/export';
import { pipeline } from '../../testcase/prepare';
import type { TestCase } from '../../testcase/types';
import { expandBlocks, inlinedFrom, missingBlockSelector } from '../expand';
import { createBlockFromSteps, insertBlockStep, setBlockSteps } from '../model';
import type { ReusableBlock } from '../types';
import { act, approved, session, shopJourney } from './fixtures';

/** "Sign in" made from the first five steps of a recorded journey (starts on /login). */
function signInBlock(): ReusableBlock {
  const { testCase } = shopJourney('signin');
  const made = createBlockFromSteps(testCase, testCase.steps.slice(0, 5).map((s) => s.id), 'Sign in', 1, 'blk-signin');
  if ('error' in made) throw new Error(made.error);
  return made.block;
}

/** A checkout test recorded on /shop: open a product, then buy it. Tab 3. */
function checkout(id = 'checkout'): TestCase {
  const s = session(id, '/shop');
  const product = act(id, { id: `${id}-product`, kind: 'click', label: 'link "Red shoe"', sourceTabId: 3 });
  const nav = act(id, { id: `${id}-nav`, kind: 'navigation', label: 'Navigate to /product/1', result: 'Route changed → /product/1', timestamp: product.timestamp + 500, sourceTabId: 3 });
  const buy = act(id, { id: `${id}-buy`, kind: 'click', label: 'button "Buy now"', sourceTabId: 3 });
  return approved(s, [product, nav, buy], [], { id, title: `${id} test` });
}

const expand = (tc: TestCase, blocks: ReusableBlock[]) => expandBlocks(blocks)(tc) as TestCase;
const specOf = (tc: TestCase) => buildRegressionSpec(tc)!.spec;
/** Positions of each text in the test body (after the step list annotation), so the order of steps can be checked. */
const positions = (spec: string, texts: string[]) => {
  const body = spec.indexOf('await test.step(');
  return texts.map((t) => spec.indexOf(t, body));
};

describe('expandBlocks', () => {
  it('returns a test case without block steps as it is', () => {
    const tc = checkout();
    expect(expandBlocks([signInBlock()])(tc)).toBe(tc);
  });

  it('inlines the block steps where the block step stands, with their actions and checkpoints', () => {
    const block = signInBlock();
    const tc = insertBlockStep(checkout(), block, 2);
    const before = structuredClone(tc);
    const out = expand(tc, [block]);
    expect(tc).toEqual(before);

    expect(out.steps.map((s) => s.action)).toEqual([
      'Click link "Red shoe"',
      'Navigate to /product/1',
      'Open /login to start "Sign in"',
      ...block.steps.map((s) => s.action),
      'Click button "Buy now"',
    ]);
    expect(out.steps.map((s) => s.step)).toEqual(out.steps.map((_, i) => i + 1));
    expect(out.steps.some((s) => s.blockId)).toBe(false);
    expect(new Set(out.steps.map((s) => s.id)).size).toBe(out.steps.length);
    // Every step points at an action that is in the recording.
    const actionIds = new Set(out.recording!.actions.map((a) => a.id));
    for (const s of out.steps) if (s.actionId) expect(actionIds.has(s.actionId)).toBe(true);
    // The greeting check still pairs with its checkpoint after the ids and times were made unique.
    const plan = planTestCase(out, out.recording!.actions, out.recording!.checkpoints);
    expect(plan.outChecks.map((c) => [c.kind, c.expectedValue])).toContainEqual(['text_contains', 'Hello']);
    const blockStepId = tc.steps[2]!.id;
    expect(inlinedFrom(`signin-email~${blockStepId}`)).toEqual({ actionId: 'signin-email', blockStepId });
    expect(inlinedFrom(`signin-email~${blockStepId}-assert`)).toEqual({ actionId: 'signin-email', blockStepId });
    expect(inlinedFrom('plain')).toBeNull();
  });

  it('builds a regression spec with the block steps in place and in order', () => {
    const block = signInBlock();
    const spec = specOf(expand(insertBlockStep(checkout(), block, 2), [block]));
    const order = positions(spec, ['link \\"Red shoe\\"', 'Navigate to /product/1', 'Open /login (start of block', ': Email"', ': Password"', 'button \\"Sign in\\"', 'Navigate to /home', 'Greeting visible', 'button \\"Buy now\\"']);
    expect(order.every((p) => p > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(spec).toContain('await page.goto(`${BASE_URL}/login`);');
    expect(spec).toContain('toContainText("Hello")');
    // The block's tab is the tab the test runs in: no multi-tab handling.
    expect(spec).not.toContain('const pages = [page];');
    // Its password step makes the test sign in by itself, as a recorded sign-in does.
    expect(spec).toContain("test.use({ storageState: { cookies: [], origins: [] }, trace: 'off' });");
  });

  it('a change to the block changes the spec of every test case that uses it', () => {
    const block = signInBlock();
    const one = insertBlockStep(checkout('one'), block, 0);
    const two = insertBlockStep(checkout('two'), block, 3);
    const run = (b: ReusableBlock) => pipeline(expandBlocks([b]))([one, two]).map(specOf);
    const [oneBefore, twoBefore] = run(block);
    expect(oneBefore).toContain('toContainText("Hello")');

    const edited = setBlockSteps(block, block.steps.map((s) => (s.assertion === 'text_contains' ? { ...s, assertValue: 'Welcome back' } : s)), 2);
    if ('error' in edited) throw new Error(edited.error);
    const [oneAfter, twoAfter] = run(edited);
    for (const [before, after] of [[oneBefore, oneAfter], [twoBefore, twoAfter]] as const) {
      expect(after).not.toBe(before);
      expect(after).toContain('toContainText("Welcome back")');
      expect(after).not.toContain('toContainText("Hello")');
    }
  });

  it('gives each use of a block its own ids, and both uses replay', () => {
    const block = signInBlock();
    const tc = insertBlockStep(insertBlockStep(checkout(), block, 0), block, 4);
    const out = expand(tc, [block]);
    const ids = out.recording!.actions.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    const checks = out.recording!.checkpoints.filter((c) => c.expectedValue === 'Hello');
    expect(checks).toHaveLength(2);
    expect(checks[0]!.createdAt).not.toBe(checks[1]!.createdAt);
    expect(specOf(out).match(/toContainText\("Hello"\)/g)).toHaveLength(2);
  });

  it('opens the block\'s page only when the test is on another route', () => {
    const block = signInBlock();
    // Recorded on /login: the block starts where the test starts.
    const onLogin = approved(session('l', '/login'), [act('l', { id: 'l-x', kind: 'click', label: 'Help' })], [], { id: 'l' });
    const atStart = expand(insertBlockStep(onLogin, block, 0), [block]);
    expect(atStart.steps[0]!.action).toBe(block.steps[0]!.action);
    // After the block the test is on /home; a second use needs /login again.
    const again = expand(insertBlockStep(insertBlockStep(onLogin, block, 0), block, 1), [block]);
    expect(again.steps.filter((s) => s.action.startsWith('Open /login')).length).toBe(1);
    // A test that navigates to /login itself first needs no extra step.
    const navLogin = act('n', { id: 'n-nav', kind: 'navigation', label: 'Navigate to /login', result: 'Route changed → /login' });
    const viaNav = approved(session('n', '/'), [navLogin], [], { id: 'n' });
    expect(expand(insertBlockStep(viaNav, block, 1), [block]).steps.some((s) => s.action.startsWith('Open /login'))).toBe(false);
  });

  it('opens the block\'s page with a goto even right after a click', () => {
    const block = signInBlock();
    // The block's actions were recorded within 5 s after this click: without care it would wait for the URL instead.
    const s = session('c', '/shop');
    const click = act('c', { id: 'c-click', kind: 'click', label: 'Account', timestamp: block.recording.actions[0]!.timestamp - 100 });
    const tc = insertBlockStep(approved(s, [click], [], { id: 'c' }), block, 1);
    const spec = specOf(expand(tc, [block]));
    expect(spec).toContain('await page.goto(`${BASE_URL}/login`);');
    expect(spec).not.toContain('waitForURL((url) => url.pathname + url.search === "/login")');
  });

  it('fails clearly at the step of a missing block instead of skipping it', () => {
    const block = signInBlock();
    const tc = insertBlockStep(checkout(), block, 1);
    const out = expand(tc, []);
    const missing = out.steps[1]!;
    expect(missing).toMatchObject({ included: true, assertion: 'visible', validation: 'failed' });
    expect(missing.action).toMatch(/^Missing block: Run block "Sign in" cannot run/);
    const spec = specOf(out);
    expect(spec).toContain('Missing block: Run block \\"Sign in\\" cannot run');
    expect(spec).toContain(`await expect(page.locator(${JSON.stringify(missingBlockSelector(block.id))})).toBeVisible();`);
    // It is placed between the steps around it.
    const order = positions(spec, ['link \\"Red shoe\\"', 'Missing block', 'Navigate to /product/1']);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('skips a removed block step, and keeps steps removed inside the block removed', () => {
    const block = signInBlock();
    const lean = { ...block, steps: block.steps.map((s, i) => (i === 4 ? { ...s, included: false } : s)) };
    const tc = insertBlockStep(insertBlockStep(checkout(), lean, 0), lean, 99);
    const removedSecond = { ...tc, steps: tc.steps.map((s, i) => (i === tc.steps.length - 1 ? { ...s, included: false } : s)) };
    const out = expand(removedSecond, [lean]);
    expect(out.steps.filter((s) => s.action === lean.steps[0]!.action)).toHaveLength(1);
    expect(out.steps.find((s) => s.action === lean.steps[4]!.action)?.included).toBe(false);
    expect(specOf(out)).not.toContain('Greeting visible');
  });

  it('runs a test case made only of blocks, starting on the first block\'s page', () => {
    const block = signInBlock();
    const empty: TestCase = { ...checkout(), recording: undefined, steps: [] };
    const out = expand(insertBlockStep(empty, block, 0), [block]);
    expect(out.recording!.session.entryRoute).toBe('/login');
    expect(out.recording!.session.id).toBe(empty.sessionId);
    expect(out.steps[0]!.action).toBe(block.steps[0]!.action);
    expect(specOf(out)).toContain('Step 1: Email');
  });

  it('merges the block\'s test data and renames a clashing variable', () => {
    const block = signInBlock();
    const withVar: ReusableBlock = {
      ...block,
      recording: {
        ...block.recording,
        session: { ...block.recording.session, testData: [{ name: 'email', envName: 'TEST_EMAIL', kind: 'email', secret: false, fieldLabel: 'Email', defaultValue: 'asha@shop.test' }] },
        actions: block.recording.actions.map((a) => (a.label === 'Email' ? { ...a, dataRef: 'email' } : a)),
      },
    };
    const host = checkout();
    const hostWithVar: TestCase = { ...host, recording: { ...host.recording!, session: { ...host.recording!.session, testData: [{ name: 'email', envName: 'TEST_EMAIL', kind: 'email', secret: false, fieldLabel: 'Email', defaultValue: 'other@shop.test' }] } } };
    const out = expand(insertBlockStep(hostWithVar, withVar, 0), [withVar]);
    expect(out.recording!.session.testData!.map((v) => [v.name, v.envName])).toEqual([['email', 'TEST_EMAIL'], ['email_2', 'TEST_EMAIL_2']]);
    expect(out.recording!.actions.find((a) => a.label === 'Email')!.dataRef).toBe('email_2');
    expect(specOf(out)).toContain('email_2: process.env.TEST_EMAIL_2 ?? "asha@shop.test"');
  });
});
