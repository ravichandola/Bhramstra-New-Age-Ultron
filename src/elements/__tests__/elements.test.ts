import { describe, expect, it } from 'vitest';
import { originPrefix } from '../../locators/playwright';
import type { LocatorPlan } from '../../locators/types';
import { buildRegressionSpec } from '../../regression/spec';
import { pipeline } from '../../testcase/prepare';
import type { TestCase } from '../../testcase/types';
import type { CheckpointItem } from '../../types/session';
import { candidateSelector, describeCandidate, stableKey } from '../key';
import { byOrigin, healElement, isFragileElement, readableLocator, renameElement, updateElementLocator, usage } from '../library';
import { linkElements, matchElement, nameFromLabel, nameFromLocator } from '../link';
import { resolveElements } from '../resolve';
import type { SharedElement } from '../types';
import { authorized, click, fragilePlan, signInPlan } from './fixtures';

const actionsOf = (tc: TestCase) => tc.recording!.actions;

/** Links test cases one after another, as authorizing them does. */
function linkAll(cases: TestCase[], library: SharedElement[] = []) {
  const linked: TestCase[] = [];
  for (const tc of cases) {
    const result = linkElements(tc, library, 100);
    library = result.library;
    linked.push(result.testCase);
  }
  return { linked, library };
}

describe('stableKey', () => {
  it('is the same for two recordings of one element, whichever candidate is selected', () => {
    const other = { ...signInPlan('another-page-load'), selectedId: 'candidate-2' };
    expect(stableKey(signInPlan(), 'shop.test')).toBe(stableKey(other, 'shop.test'));
    expect(stableKey(signInPlan(), 'shop.test')).toContain('testId:login');
  });

  it('is the same for a frame recorded with the older origin match and with today\'s', () => {
    const old = { ...signInPlan(), frames: ['iframe[src^="https://pay.test"] >> nth=1'] };
    const current = { ...signInPlan(), frames: [`${originPrefix('https://pay.test')} >> nth=1`] };
    expect(stableKey(old, 'shop.test')).toBe(stableKey(current, 'shop.test'));
    expect(stableKey({ ...old, frames: ['iframe[src^="https://pay.test"] >> nth=0'] }, 'shop.test')).not.toBe(stableKey(current, 'shop.test'));
  });

  it('differs by app and by frame', () => {
    const key = stableKey(signInPlan(), 'shop.test');
    expect(stableKey(signInPlan(), 'admin.test')).not.toBe(key);
    expect(stableKey(signInPlan(), 'shop.test', 'iframe[name="pay"]')).not.toBe(key);
    expect(stableKey({ ...signInPlan(), frames: ['iframe'] }, 'shop.test')).not.toBe(key);
  });

  it('prefers a test id, then role and name, then label, then placeholder', () => {
    const plan = signInPlan();
    const roleOnly: LocatorPlan = { ...plan, candidates: plan.candidates.slice(1) };
    expect(stableKey(roleOnly, 'o')).toContain('role:button:Sign in');
    const field: LocatorPlan = { ...plan, candidates: [
      { id: 'p', steps: [{ kind: 'placeholder', value: 'you@example.com' }], matchCount: 1, fragile: false, reason: '' },
      { id: 'l', steps: [{ kind: 'label', value: 'Email' }], matchCount: 1, fragile: false, reason: '' },
    ] };
    expect(stableKey(field, 'o')).toContain('label:Email');
  });

  it('is null for position-only, fragile, ambiguous, text-only or unreplayable locators', () => {
    expect(stableKey(fragilePlan(), 'o')).toBeNull();
    expect(stableKey(undefined, 'o')).toBeNull();
    const plan = signInPlan();
    expect(stableKey({ ...plan, unsupported: 'Closed shadow roots cannot be replayed' }, 'o')).toBeNull();
    const ambiguous = { ...plan, candidates: plan.candidates.map((c) => ({ ...c, matchCount: 3 })) };
    expect(stableKey(ambiguous, 'o')).toBeNull();
    const dataName = { ...plan, candidates: [{ id: 'r', steps: [{ kind: 'role' as const, role: 'link', name: 'Order 123456' }], matchCount: 1, fragile: true, reason: '' }] };
    expect(stableKey(dataName, 'o')).toBeNull();
    const text = { ...plan, candidates: [{ id: 't', steps: [{ kind: 'text' as const, value: 'Sign in' }], matchCount: 1, fragile: false, reason: '' }] };
    expect(stableKey(text, 'o')).toBeNull();
  });

  it('accepts a role scoped to a named container', () => {
    const plan: LocatorPlan = { ...signInPlan(), candidates: [
      { id: 's', steps: [{ kind: 'role', role: 'dialog', name: 'Cart' }, { kind: 'role', role: 'button', name: 'Remove' }], matchCount: 1, fragile: false, reason: '' },
    ] };
    expect(stableKey(plan, 'o')).toContain('role:dialog:Cart >> role:button:Remove');
  });
});

describe('candidate text', () => {
  it('writes selectors the way the recorder does and describes them for people', () => {
    const [testId, role, css] = signInPlan().candidates;
    expect(candidateSelector(testId!)).toBe('testId="login"');
    expect(candidateSelector(role!)).toBe('role=button[name="Sign in"]');
    expect(candidateSelector(css!)).toBe('form > button:nth-of-type(2)');
    expect(describeCandidate(role!)).toBe('Button named "Sign in"');
    expect(describeCandidate({ id: 'x', steps: [{ kind: 'role', role: 'dialog', name: 'Cart' }, { kind: 'testId', value: 'rm' }], matchCount: 1, fragile: false, reason: '' }))
      .toBe('Test ID "rm" inside Dialog named "Cart"');
  });
});

describe('names', () => {
  it('come from the recorded label, never from a typed value', () => {
    expect(nameFromLabel('Click on "Sign in" button')).toBe('Sign in button');
    expect(nameFromLabel('Enter "asha@acme.in" in "Email" input')).toBe('Email input');
    expect(nameFromLabel('Select "India" in "Country" dropdown')).toBe('Country dropdown');
    expect(nameFromLabel('Drag "Card" button to "Done"')).toBe('Card button');
    expect(nameFromLabel('Navigate to /home')).toBeNull();
    expect(nameFromLabel(`Click on "${'x'.repeat(200)}" button`)!.length).toBeLessThanOrEqual(80);
  });

  it('come from the locator for checks', () => {
    expect(nameFromLocator(signInPlan())).toBe('login');
    expect(nameFromLocator({ ...signInPlan(), candidates: signInPlan().candidates.slice(1) })).toBe('Sign in button');
    expect(nameFromLocator(fragilePlan())).toBeNull();
  });
});

describe('linkElements', () => {
  it('links two test cases recorded separately that click the same button to one element', () => {
    const { linked, library } = linkAll([authorized('t1', [click('t1')]), authorized('t2', [click('t2', { timestamp: 99 })])]);
    expect(library).toHaveLength(1);
    expect(library[0]).toMatchObject({ name: 'Sign in button', origin: 'shop.test', selector: 'testId="login"', updatedAt: 100 });
    expect(actionsOf(linked[0]!)[0]!.elementId).toBe(library[0]!.id);
    expect(actionsOf(linked[1]!)[0]!.elementId).toBe(library[0]!.id);
    expect(usage(library, linked)).toEqual({ [library[0]!.id]: ['t1', 't2'] });
  });

  it('gives the same element the same id on another computer', () => {
    const a = linkElements(authorized('t1', [click('t1')]), [], 1);
    const b = linkElements(authorized('t9', [click('t9')]), [], 2);
    expect(a.created[0]!.id).toBe(b.created[0]!.id);
    // A workspace's element is another element than the one on this computer.
    const shared = linkElements(authorized('t1', [click('t1')], [], { workspaceId: 'w1' }), [], 1);
    expect(shared.created[0]!.id).not.toBe(a.created[0]!.id);
    expect(shared.created[0]!.workspaceId).toBe('w1');
  });

  it('never links fragile locators', () => {
    const tc = authorized('t1', [click('t1', { locator: fragilePlan(), selector: 'div > span:nth-of-type(3)' }), click('t1', { id: 'nav', kind: 'navigation', label: 'Open /' })]);
    const result = linkElements(tc, [], 1);
    expect(result.library).toEqual([]);
    expect(result.testCase).toBe(tc);
    expect(actionsOf(result.testCase)[0]!.elementId).toBeUndefined();
  });

  it('is idempotent and does not mutate its inputs', () => {
    const tc = authorized('t1', [click('t1')]);
    const before = structuredClone(tc);
    const first = linkElements(tc, [], 1);
    expect(tc).toEqual(before);
    const again = linkElements(first.testCase, first.library, 2);
    expect(again.testCase).toBe(first.testCase);
    expect(again.library).toBe(first.library);
    expect(again.created).toEqual([]);
  });

  it('leaves drafts and test cases without a recording alone', () => {
    const draft = { ...authorized('t1', [click('t1')]), status: 'draft' as const };
    expect(linkElements(draft, [], 1).testCase).toBe(draft);
    const legacy = { ...authorized('t2', [click('t2')]), recording: undefined };
    expect(linkElements(legacy, [], 1).testCase).toBe(legacy);
  });

  it('links a check and its checkpoint action to the same element', () => {
    const cp: CheckpointItem = { id: 'c1', sessionId: 't1', kind: 'visible', selector: 'testId="login"', locator: signInPlan(), expectedValue: '', actualValue: '', status: 'pass', createdAt: 50 };
    const checkAction = click('t1', { id: 'a2', kind: 'checkpoint', timestamp: 50, label: 'Check' });
    const { testCase, library } = linkElements(authorized('t1', [click('t1'), checkAction], [cp]), [], 1);
    expect(library).toHaveLength(1);
    expect(testCase.recording!.checkpoints[0]!.elementId).toBe(library[0]!.id);
    expect(actionsOf(testCase).map((a) => a.elementId)).toEqual([library[0]!.id, library[0]!.id]);
  });

  it('relinks an action whose element is gone', () => {
    const tc = authorized('t1', [click('t1', { elementId: 'el-gone' })]);
    const { testCase, library } = linkElements(tc, [], 1);
    expect(actionsOf(testCase)[0]!.elementId).toBe(library[0]!.id);
  });

  it('matchElement finds the linked element first, else the one with the same identity', () => {
    const { library } = linkElements(authorized('t1', [click('t1')]), [], 1);
    expect(matchElement(click('x'), library, 'shop.test')).toBe(library[0]);
    expect(matchElement(click('x'), library, 'other.test')).toBeUndefined();
    expect(matchElement({ ...click('x', { locator: fragilePlan() }), elementId: library[0]!.id }, library, 'o')).toBe(library[0]);
  });
});

describe('resolveElements', () => {
  it('changing the element changes the regression spec of every test case that uses it', () => {
    const { linked, library } = linkAll([authorized('t1', [click('t1')]), authorized('t2', [click('t2')])]);
    const before = linked.map((tc) => buildRegressionSpec(tc)!.spec);
    expect(before.every((s) => s.includes('getByTestId("login")'))).toBe(true);

    const moved = updateElementLocator(library[0]!, 'candidate-1', 200)!;
    const prepare = pipeline(resolveElements([moved]));
    const after = prepare(linked).map((tc) => buildRegressionSpec(tc)!.spec);
    // The element's chosen locator is tried first; the old one stays only as a self-healing fallback.
    const primary = (spec: string) => spec.split('\n')[spec.split('\n').findIndex((l) => l.includes('await healTarget(')) + 1] ?? '';
    for (const spec of after) {
      expect(primary(spec)).toContain('getByRole("button", { name: "Sign in", exact: true })');
      expect(primary(spec)).not.toContain('getByTestId("login")');
    }
    // The stored test cases are not changed.
    expect(actionsOf(linked[0]!)[0]!.locator!.selectedId).toBe('candidate-0');
  });

  it('keeps step targets the reviewer left alone in step with the element, and their own edits', () => {
    const tc = authorized('t1', [click('t1')]);
    const { testCase, library } = linkElements(tc, [], 1);
    const steps = testCase.steps.map((s) => ({ ...s, target: 'testId="login"' }));
    const edited = { ...testCase, steps: [...steps, { ...steps[0]!, id: 'own', target: '#mine' }] };
    const moved = updateElementLocator(library[0]!, 'candidate-1', 2)!;
    const out = resolveElements([moved])(edited) as TestCase;
    expect(out.steps[0]!.target).toBe('role=button[name="Sign in"]');
    expect(out.steps[1]!.target).toBe('#mine');
  });

  it('applies the element frame', () => {
    const { testCase, library } = linkElements(authorized('t1', [click('t1')]), [], 1);
    const framed = { ...library[0]!, frameSelector: 'iframe[name="pay"]' };
    const out = resolveElements([framed])(testCase) as TestCase;
    expect(actionsOf(out)[0]!.frameSelector).toBe('iframe[name="pay"]');
  });

  it('returns old test cases without elementId, and links to missing elements, unchanged', () => {
    const old = authorized('t1', [click('t1')]);
    const { library } = linkElements(authorized('t2', [click('t2')]), [], 1);
    expect(resolveElements(library)(old)).toBe(old);
    const dangling = authorized('t3', [click('t3', { elementId: 'el-missing' })]);
    expect(resolveElements(library)(dangling)).toBe(dangling);
    expect(resolveElements([])(dangling)).toBe(dangling);
    const noRecording = { ...old, recording: undefined };
    expect(resolveElements(library)(noRecording)).toBe(noRecording);
  });
});

describe('library edits', () => {
  const element = () => linkElements(authorized('t1', [click('t1')]), [], 1).library[0]!;

  it('choosing another candidate updates the selector; an unknown one is refused', () => {
    const e = element();
    const next = updateElementLocator(e, 'candidate-1', 5)!;
    expect(next).toMatchObject({ selector: 'role=button[name="Sign in"]', updatedAt: 5, locator: { selectedId: 'candidate-1' } });
    expect(updateElementLocator(e, 'nope')).toBeNull();
    expect(updateElementLocator(e, 'candidate-0')).toBe(e);
    expect(e.locator.selectedId).toBe('candidate-0');
  });

  it('renames with a cleaned name and refuses an empty one', () => {
    const e = element();
    expect(renameElement(e, '  Login   button ', 3)).toMatchObject({ name: 'Login button', updatedAt: 3 });
    expect(renameElement(e, '   ')).toBeNull();
  });

  it('says how the element is found and when it is fragile', () => {
    const e = element();
    expect(readableLocator(e)).toBe('Test ID "login"');
    expect(isFragileElement(e)).toBe(false);
    expect(isFragileElement(updateElementLocator(e, 'candidate-2')!)).toBe(true);
  });

  it('groups elements by app', () => {
    const e = element();
    const groups = byOrigin([{ ...e, id: 'b', name: 'B', origin: 'z.test' }, { ...e, id: 'a', name: 'A' }, e]);
    expect(groups.map(([origin, list]) => [origin, list.map((x) => x.name)])).toEqual([['shop.test', ['A', 'Sign in button']], ['z.test', ['B']]]);
  });
});

describe('healElement', () => {
  it('returns the linked element with the candidate that worked', () => {
    const { testCase, library } = linkElements(authorized('t1', [click('t1')]), [], 1);
    const healed = healElement(library, testCase, 't1-a1', 'candidate-1', 9);
    expect(healed).toMatchObject({ id: library[0]!.id, selector: 'role=button[name="Sign in"]', updatedAt: 9 });
  });

  it('returns null when the step is not linked, unknown, or the candidate is missing', () => {
    const plain = authorized('t1', [click('t1')]);
    const { testCase, library } = linkElements(plain, [], 1);
    expect(healElement(library, plain, 't1-a1', 'candidate-1')).toBeNull();
    expect(healElement(library, testCase, 'nope', 'candidate-1')).toBeNull();
    expect(healElement(library, testCase, 't1-a1', 'candidate-9')).toBeNull();
    expect(healElement([], testCase, 't1-a1', 'candidate-1')).toBeNull();
  });
});
