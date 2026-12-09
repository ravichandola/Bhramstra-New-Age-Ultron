import type { LocatorPlan, LocatorStep } from './types';

export function renderSteps(steps: LocatorStep[], root = 'page'): string {
  return steps.reduce((expression, step) => {
    if (step.kind === 'role') return `${expression}.getByRole(${JSON.stringify(step.role)}, { name: ${JSON.stringify(step.name)}, exact: true })`;
    if (step.kind === 'css') return `${expression}.locator(${JSON.stringify(step.value)})`;
    const method = { testId: 'getByTestId', label: 'getByLabel', placeholder: 'getByPlaceholder', text: 'getByText' }[step.kind];
    return `${expression}.${method}(${JSON.stringify(step.value)}${step.kind === 'testId' ? '' : ', { exact: true }'})`;
  }, root);
}

export function renderLocator(plan: LocatorPlan): { expression: string; review?: string } {
  const option = plan.candidates.find((candidate) => candidate.id === plan.selectedId);
  const root = plan.frames.reduce((expression, frame) => `${expression}.frameLocator(${JSON.stringify(frame)})`, 'page');
  return {
    expression: option ? renderSteps(option.steps, root) : `${root}.locator('html')`,
    review: plan.unsupported || (!option ? 'No locator candidate recorded.' : option.matchCount !== 1 ? `Locator matched ${option.matchCount} elements during capture. Review this step before replay.` : undefined),
  };
}
