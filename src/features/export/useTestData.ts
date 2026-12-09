import { useMemo } from 'react';
import { detectTestData, type DetectedVariable } from '../../testdata/plan';
import { useAiStore } from '../../store/useAiStore';
import { useTestDataStore } from '../../store/useTestDataStore';
import type { ActionItem } from '../../types/session';

const NONE: DetectedVariable[] = [];

export interface TestDataView {
  detected: DetectedVariable[];
  /** What exports actually use: nothing when the user turned parameterization off. */
  active: DetectedVariable[];
  enabled: boolean;
}

/** Detects test-data variables in the recorded steps, honouring AI-suggested names and the on/off preference. */
export function useTestData(recordedActions: readonly ActionItem[]): TestDataView {
  const enabled = useTestDataStore((s) => s.enabled);
  const names = useAiStore((s) => s.variableNames);
  const detected = useMemo(() => detectTestData(recordedActions, names), [recordedActions, names]);
  return { detected, active: enabled ? detected : NONE, enabled };
}
