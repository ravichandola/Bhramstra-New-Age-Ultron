import { describe, expect, it } from 'vitest';
import { renderLocator, renderSteps } from '../playwright';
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
