/**
 * Approving many submitted test cases at once. Who may approve is the database's rule, applied to each case as it
 * is for one; this only decides which cases must be opened on their own.
 */
import type { TestCaseSummary } from './testCase';

export interface ApprovalCandidate {
  testCase: TestCaseSummary;
  /** Why it cannot be approved without opening it. Null when it can. */
  blocked: string | null;
}

const UNDECIDED = /(^|\n)\s*needs review:/i;

export function approvalCandidates(testCases: readonly TestCaseSummary[]): ApprovalCandidate[] {
  return testCases
    .filter((tc) => tc.status === 'submitted')
    .map((testCase) => ({
      testCase,
      blocked: testCase.steps?.some((s) => UNDECIDED.test(s.expected ?? '')) ? 'An expected result still says “Needs review”.' : null,
    }));
}

export interface ApprovalResult {
  approved: number;
  refused: { title: string; reason: string }[];
}

/** One at a time, so that one refusal does not stop the rest. `approve` throws when it is refused. */
export async function approveEach(
  testCases: readonly TestCaseSummary[],
  approve: (testCase: TestCaseSummary) => Promise<unknown>,
  onProgress: (at: number) => void = () => {},
): Promise<ApprovalResult> {
  const result: ApprovalResult = { approved: 0, refused: [] };
  for (const [index, testCase] of testCases.entries()) {
    onProgress(index + 1);
    try {
      await approve(testCase);
      result.approved += 1;
    } catch (err) {
      result.refused.push({ title: testCase.title, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return result;
}
