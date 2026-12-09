import type { TestCase } from './types';

/** What the AI tester knew about each page step it took. Mirrors the fields of the runner's step record. */
export interface AgentStepFacts {
  describe: string | null;
  seen: string[];
  targetName: string | null;
}

const clean = (s: string) => s.replace(/…$/, '').trim().toLowerCase();

/**
 * The recorder captured WHAT was clicked; the AI tester knows WHY and what it looked like. Pairs each recorded step
 * with the agent step that touched the same control (in order) and writes it the way a person would: the control's
 * words, its kind, the card it sits in, and what visibly changed. Steps the recorder verified keep their assertion.
 */
export function enrichTestCase(
  testCase: TestCase,
  agentSteps: readonly AgentStepFacts[],
  meta: { goal?: string; summary?: string }
): TestCase {
  const facts = agentSteps.filter((s) => s.describe);
  let cursor = 0;
  const steps = testCase.steps.map((step) => {
    if (!step.actionId) return step;
    const text = step.action.toLowerCase();
    const at = facts.findIndex((f, i) => i >= cursor && f.targetName && text.includes(clean(f.targetName)));
    if (at < 0) return step;
    cursor = at + 1;
    const fact = facts[at]!;
    const seenText = fact.seen.join('; ');
    return {
      ...step,
      action: fact.describe!,
      expected: step.assertion === null && seenText ? seenText : step.expected,
    };
  });
  const goal = meta.goal?.trim();
  return {
    ...testCase,
    title: goal ? `AI test: ${goal}` : testCase.title,
    objective: goal ? `Check that: ${goal}` : meta.summary?.trim() || testCase.objective,
    steps,
  };
}
