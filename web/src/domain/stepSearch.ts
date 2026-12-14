import type { StepWords, TestCaseSummary } from './testCase';

export interface StepMatch {
  /** Position of the step in its test case, from 1. */
  number: number;
  /** What matched: the step itself, or a step inside the flow it runs. */
  text: string;
}

interface Flow {
  id: string;
  steps: readonly StepWords[];
}

/**
 * The steps of a test case that have these words in their action or expected result. A step that runs a flow also
 * matches on what is inside the flow, so "password" finds every test that signs in through it.
 */
export function matchingSteps(testCase: Pick<TestCaseSummary, 'steps'>, words: string, flows: readonly Flow[] = []): StepMatch[] {
  const wanted = words.trim().toLowerCase();
  if (!wanted) return [];
  const has = (s: StepWords) => `${s.action} ${s.expected ?? ''}`.toLowerCase().includes(wanted);
  return (testCase.steps ?? []).flatMap((step, i) => {
    if (has(step)) return [{ number: i + 1, text: step.action }];
    const inside = step.blockId ? flows.find((f) => f.id === step.blockId)?.steps.find(has) : undefined;
    return inside ? [{ number: i + 1, text: `${step.action} → ${inside.action}` }] : [];
  });
}
