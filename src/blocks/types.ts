import type { TestCaseRecording, TestCaseStep } from '../testcase/types';

/**
 * A part of a journey recorded once ("Sign in", "Add to cart") and used by many test cases. A test case points at
 * it with one step (`TestCaseStep.blockId`); the block's steps are inlined only when a spec is built, so changing
 * the block changes every test case that uses it.
 */
export interface ReusableBlock {
  id: string;
  /** "Sign in" */
  name: string;
  /** Its own reviewed steps, in order. Their `actionId`s point into `recording`. */
  steps: TestCaseStep[];
  /** The actions and checkpoints the steps replay. `session.entryRoute` is the page the block starts on. */
  recording: TestCaseRecording;
  updatedAt: number;
  /** The workspace it is shared with; absent for a block that lives on this computer only. */
  workspaceId?: string;
  /** User id of the workspace member who created it; absent for local-only blocks. */
  createdBy?: string;
  /** The server's updated_at of the copy last applied here. */
  remoteUpdatedAt?: string;
  /** Recording kept as a file in the workspace bucket and not downloaded yet. */
  recordingPath?: string;
}
