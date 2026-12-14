import type { Suite } from '../shared-kernel/suites';

export { addItems, cleanSuiteName, createSuite, enabledItems, moveItem, normalizeBaseUrl, patchItem, removeItem } from '../shared-kernel/suites';

/** An automation suite of the workspace. `updatedAt` guards against saving over someone else's change. */
export type SharedSuite = Suite & { updatedAt: string };

/** A test case as a suite can use it. */
export interface SuiteCandidate {
  id: string;
  title: string;
  /** Authorized and recorded: the side panel removes anything else from a suite. */
  runnable: boolean;
}
