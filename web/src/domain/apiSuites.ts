import type { ApiSuite } from '../shared-kernel/features';

export interface ApiRunSummary {
  id: string;
  at: string;
  by: string;
  passed: number;
  failed: number;
  review: number;
  skipped: number;
  /** Titles of the cases that failed. */
  failures: string[];
}

export interface SharedApiSuite {
  id: string;
  name: string;
  suite: ApiSuite;
  updatedAt: string;
  updatedBy: string;
  /** Newest first. */
  runs: ApiRunSummary[];
}

/** Share of the cases that were judged and passed; null when none was judged. */
export function passRate(run: ApiRunSummary): number | null {
  const judged = run.passed + run.failed;
  return judged ? Math.round((run.passed / judged) * 100) : null;
}
