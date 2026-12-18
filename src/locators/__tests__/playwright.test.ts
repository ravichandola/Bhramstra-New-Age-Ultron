import { describe, expect, it } from 'vitest';
import { normalizeFrame, originPrefix, renderLocator, renderSteps } from '../playwright';
import type { LocatorPlan } from '../types';

const plan = (over: Partial<LocatorPlan> = {}): LocatorPlan => ({
  version: 1,
  selector: '',
  candidates: [
    {
      id: 'candidate-0',
      steps: [{ kind: 'testId', value: 'save' }],
      matchCount: 1,
      fragile: false,
      reason: 'Explicit test ID',
    },
  ],
  selectedId: 'candidate-0',
  frames: [],
  documentId: 'doc',
  ...over,
});

describe('renderSteps', () => {
  it('chains scoped steps with exact matching', () => {
    expect(
      renderSteps([
        { kind: 'role', role: 'dialog', name: 'Edit' },
        { kind: 'text', value: 'Save' },
      ])
    ).toBe('page.getByRole("dialog", { name: "Edit", exact: true }).getByText("Save", { exact: true })');
  });

  it('escapes quotes in values', () => {
    expect(renderSteps([{ kind: 'css', value: '[a="b"]' }])).toBe('page.locator("[a=\\"b\\"]")');
  });
});

describe('normalizeFrame', () => {
  it('writes a frame path recorded before the exact origin match in today\'s form', () => {
    expect(normalizeFrame('iframe[src^="https://pay.test"] >> nth=1')).toBe(`${originPrefix('https://pay.test')} >> nth=1`);
  });
  it('leaves any other frame path as it is', () => {
    for (const frame of ['iframe', '#pay', 'iframe[name="stripe"]', `${originPrefix('https://pay.test')} >> nth=0`, 'iframe[src^="a"] >> nth=x']) {
      expect(normalizeFrame(frame)).toBe(frame);
    }
  });
});

describe('renderLocator', () => {
  it('renders a unique locator without review notes', () => {
    expect(renderLocator(plan())).toEqual({ expression: 'page.getByTestId("save")', review: undefined });
  });

  it('wraps frames with frameLocator', () => {
    expect(renderLocator(plan({ frames: ['iframe#a'] })).expression).toBe(
      'page.frameLocator("iframe#a").getByTestId("save")'
    );
  });

  it('flags ambiguous captures for review', () => {
    const p = plan();
    p.candidates[0]!.matchCount = 3;
    expect(renderLocator(p).review).toContain('matched 3');
  });

  it('surfaces unsupported reasons and missing candidates', () => {
    expect(renderLocator(plan({ unsupported: 'closed shadow' })).review).toBe('closed shadow');
    const none = renderLocator(plan({ candidates: [], selectedId: '' }));
    expect(none.expression).toBe("page.locator('html')");
    expect(none.review).toBe('No locator candidate recorded.');
  });
});
