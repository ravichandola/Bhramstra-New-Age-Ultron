import type { LocatorPlan, LocatorStep } from './types';

/** A table or grid row, as CSS. Kept here: this file is bundled into an Edge Function and must stay free of DOM code. */
const ROW_SELECTOR = ':is(tr, [role="row"])';

export function renderSteps(steps: LocatorStep[], root = 'page'): string {
  // The inner `has` locator must belong to the same frame as the row, so it starts at the same root.
  return steps.reduce((expression, step) => {
    if (step.kind === 'role') return `${expression}.getByRole(${JSON.stringify(step.role)}, { name: ${JSON.stringify(step.name)}, exact: ${step.exact === false ? 'false' : 'true'} })`;
    if (step.kind === 'row') return `${expression}.locator('tr, [role="row"]').filter({ has: ${root}.getByText(${JSON.stringify(step.value)}, { exact: true }) })`;
    if (step.kind === 'css') return `${expression}.locator(${JSON.stringify(step.value)})`;
    const method = { testId: 'getByTestId', label: 'getByLabel', placeholder: 'getByPlaceholder', text: 'getByText' }[step.kind];
    return `${expression}.${method}(${JSON.stringify(step.value)}${step.kind === 'testId' ? '' : ', { exact: true }'})`;
  }, root);
}

/** The Playwright selector string the engine stores in `LocatorPlan.selector` for a candidate's steps. */
export function selectorOf(steps: readonly LocatorStep[]): string {
  return steps.map((s) => {
    if (s.kind === 'role') return `role=${s.role}[name=${JSON.stringify(s.name)}]`;
    if (s.kind === 'css') return s.value;
    if (s.kind === 'row') return `${ROW_SELECTOR}:has(:text-is(${JSON.stringify(s.value)}))`;
    return `${s.kind}=${JSON.stringify(s.value)}`;
  }).join(' >> ');
}

const frameRoot = (plan: LocatorPlan) => plan.frames.reduce((expression, frame) => `${expression}.frameLocator(${JSON.stringify(frame)})`, 'page');

/**
 * What a self-healing step tries, in order: the selected candidate, then the others as recorded. Fragile
 * (position-only CSS) candidates are never fallbacks: matching one element by position does not show it is the
 * same element. Empty when there is nothing to fall back to.
 */
export function healCandidates(plan: LocatorPlan): { id: string; expression: string }[] {
  const selected = plan.candidates.find((c) => c.id === plan.selectedId);
  if (!selected || plan.unsupported) return [];
  const root = frameRoot(plan);
  const byRow = (c: (typeof plan.candidates)[number]) => c.steps.some((s) => s.kind === 'row');
  const fallbacks = plan.candidates.filter((c) => c.id !== selected.id && !c.fragile && c.steps.length > 0 && (!byRow(selected) || byRow(c)));
  if (fallbacks.length === 0) return [];
  return [selected, ...fallbacks].map((c) => ({ id: c.id, expression: renderSteps(c.steps, root) }));
}

export function renderLocator(plan: LocatorPlan): { expression: string; review?: string } {
  const option = plan.candidates.find((candidate) => candidate.id === plan.selectedId);
  const root = frameRoot(plan);
  return {
    expression: option ? renderSteps(option.steps, root) : `${root}.locator('html')`,
    review: plan.unsupported || (!option ? 'No locator candidate recorded.' : option.matchCount !== 1 ? `Locator matched ${option.matchCount} elements during capture. Review this step before replay.` : undefined),
  };
}
