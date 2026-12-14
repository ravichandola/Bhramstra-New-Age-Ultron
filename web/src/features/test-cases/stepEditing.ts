import type { SharedTestCaseStep } from '../../domain/testCase';
import type { TestCaseStep } from '../../shared-kernel/testCases';

/** What a view of the steps needs to select and change them. */
export interface StepEditing {
  selectedStep: SharedTestCaseStep | null;
  onSelect: (stepId: string) => void;
  onChangeSteps: (change: (steps: TestCaseStep[]) => TestCaseStep[]) => void;
  onChangeStep: (stepId: string, patch: Partial<SharedTestCaseStep>) => void;
}
