import { isBlockStep, type TestCaseRecording, type TestCaseStep, type TestDataRow } from '../shared-kernel/testCases';

export type TestCaseStatus = 'draft' | 'submitted' | 'approved' | 'rejected';
export type ReviewDecision = 'approve' | 'reject' | 'send_back';

export type SharedTestCaseStep = TestCaseStep & {
  /** Where its box was dragged to in the flow. Only the picture: the order of a run comes from the list. */
  position?: { x: number; y: number };
  [key: string]: unknown;
};

export interface PublishedSnapshot {
  revision: number;
  title: string;
  objective?: string;
  preconditions?: string;
  steps: SharedTestCaseStep[];
  data_sets?: TestDataRow[];
  decided_at?: string | null;
  reviewer_name?: string | null;
}

export interface SharedTestCase {
  id: string;
  title: string;
  objective?: string;
  preconditions?: string;
  status: string;
  author: string;
  authorId?: string | null;
  updatedAt: string | null;
  revision?: number;
  hasRecording?: boolean;
  recording?: TestCaseRecording | null;
  dataSets?: TestDataRow[];
  approvals?: Array<{ user_id: string; name: string; at: string }>;
  approvalsNeeded?: number;
  reviewComment?: string | null;
  publishedSnapshot?: PublishedSnapshot | null;
  steps: SharedTestCaseStep[];
}

export interface TestCaseSummary {
  id: string;
  title: string;
  status: TestCaseStatus;
  author: string;
  updatedAt: string | null;
  stepCount: number;
  revision: number;
  /** The words of each step, for searching. */
  steps?: StepWords[];
}

export interface StepWords {
  action: string;
  expected?: string;
  blockId?: string;
}

export interface WaitingCase {
  id: string;
  title: string;
  author: string;
  submittedAt: string | null;
  approvals: number;
  approvalsNeeded: number;
}

/** The part of a test case the web editor changes. */
export interface DraftContent {
  title: string;
  objective: string;
  preconditions: string;
  steps: SharedTestCaseStep[];
}

export function toDraft(tc: SharedTestCase): DraftContent {
  return {
    title: tc.title,
    objective: tc.objective ?? '',
    preconditions: tc.preconditions ?? '',
    steps: tc.steps.map((s) => ({ ...s })),
  };
}

export function manualStep(id: string, position: number): SharedTestCaseStep {
  return {
    id,
    step: position,
    action: '',
    expected: '',
    assertion: null,
    assertValue: '',
    target: '',
    observed: 'Added in web editor',
    validation: 'inferred',
    included: true,
    edited: true,
  };
}

export function stepKind(s: SharedTestCaseStep): { text: string; tone: 'accent' | 'success' | 'warning' } {
  if (s.decision) return { text: 'If / Else', tone: 'warning' };
  if (s.blockId?.startsWith('lib-')) return { text: 'Recorded step', tone: 'success' };
  if (isBlockStep(s)) return { text: 'Reusable Block', tone: 'accent' };
  if (s.actionId && s.assertion) return { text: 'Recorded + Check', tone: 'success' };
  if (s.actionId) return { text: 'Recorded action', tone: 'success' };
  if (s.assertion) return { text: 'Assertion', tone: 'accent' };
  return { text: 'Manual instruction', tone: 'warning' };
}

/** A save refused because someone else saved first. */
export function isRevisionConflict(message: string): boolean {
  const text = message.toLowerCase();
  return text.includes('updated by someone else') || text.includes('revision');
}
