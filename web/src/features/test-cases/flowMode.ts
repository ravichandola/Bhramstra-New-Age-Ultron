import { useState } from 'react';
import type { SharedTestCaseStep } from '../../domain/testCase';

/** `auto` arranges the boxes; `free` keeps them where they were dragged. */
export type FlowMode = 'auto' | 'free';

/**
 * The arrangement shown for one test case. The choice is remembered in this browser; without one, a case whose
 * boxes were dragged (by anyone) opens as they were left. Switching to `auto` keeps the positions.
 */
export function useFlowMode(caseId: string, steps: readonly SharedTestCaseStep[]) {
  const key = `bhramastra-admin:flow-mode:${caseId}`;
  const [chosen, setChosen] = useState<FlowMode | null>(() => {
    const value = localStorage.getItem(key);
    return value === 'auto' || value === 'free' ? value : null;
  });
  const choose = (mode: FlowMode) => {
    localStorage.setItem(key, mode);
    setChosen(mode);
  };
  return [chosen ?? (steps.some((s) => s.position) ? 'free' : 'auto'), choose] as const;
}
