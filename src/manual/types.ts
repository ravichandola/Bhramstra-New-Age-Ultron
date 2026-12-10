/** A named group of authorized test cases that a person runs by hand. */
export interface ManualSuite {
  id: string;
  name: string;
  /** Test case ids in the order they are run. */
  testCaseIds: string[];
  createdAt: number;
  /** The workspace it is shared with; absent while it is on this computer only. */
  workspaceId?: string;
}

export type ManualStatus = 'pending' | 'passed' | 'failed' | 'blocked' | 'skipped';

export interface ManualCaseResult {
  testCaseId: string;
  title: string;
  status: ManualStatus;
  note?: string;
}

/** One pass through a manual suite. Kept while it is in progress so closing the panel does not lose it. */
export interface ManualRun {
  id: string;
  suiteId: string;
  suiteName: string;
  /** Who ran it. Free text, optional. */
  tester: string;
  startedAt: number;
  /** Set when the run was finished; a run without it is still in progress. */
  finishedAt?: number;
  results: ManualCaseResult[];
  workspaceId?: string;
}

export interface ManualRunSummary {
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  pending: number;
}
