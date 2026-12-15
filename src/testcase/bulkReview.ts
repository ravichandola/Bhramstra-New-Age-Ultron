/**
 * Which pending test cases a bulk step may take. Pure. Who may submit or authorize is not decided here: the
 * store's `submit` and `decide` enforce that for one case and for many alike.
 */
import { submitBlocker } from './generate';
import type { TestCase } from './types';

export type BulkAction = 'submit' | 'authorize';

export interface BulkCandidate {
  testCase: TestCase;
  /** Why it has to be opened on its own. Null when it can go in bulk. */
  blocked: string | null;
}

/** An expected result that is still unknown (see src/apiImport) is never signed off in bulk. */
const UNDECIDED = /(^|\n)\s*needs review:/i;

function blocker(tc: TestCase, action: BulkAction): string | null {
  if (tc.steps.some((s) => s.included && UNDECIDED.test(s.expected))) return 'An expected result still says “Needs review”.';
  if (action === 'authorize') return tc.pendingDecision ? 'A decision is already being sent.' : null;
  // The confirmation is given once for the whole selection, so it is not a reason here.
  return submitBlocker({ ...tc, authorChecked: true });
}

export function bulkCandidates(testCases: readonly TestCase[], action: BulkAction): BulkCandidate[] {
  const status = action === 'submit' ? 'draft' : 'submitted';
  return testCases.filter((tc) => tc.status === status).map((testCase) => ({ testCase, blocked: blocker(testCase, action) }));
}
