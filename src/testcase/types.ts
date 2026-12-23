import type { PdfSpec } from '../pdf/types';
import type { TableSpec } from '../tables/types';
import type { ActionItem, CheckpointItem, CheckpointKind, RecordingSession } from '../types/session';

/** draft = being reviewed by the recorder, submitted = waiting for a test engineer, approved/rejected = final. */
export type TestCaseStatus = 'draft' | 'submitted' | 'approved' | 'rejected';

/**
 * passed/failed: a checkpoint evaluated in the page. observed: this is what the page did when it was
 * recorded. It is a snapshot of current behavior, NOT proof it is correct. inferred: nothing was seen, so it is a guess.
 */
export type StepValidation = 'passed' | 'failed' | 'observed' | 'inferred';

export interface TestCaseStep {
  id: string;
  /** The recorded action this step came from. Absent for steps added during review. */
  actionId?: string;
  /**
   * The step stands for a whole reusable block (src/blocks), referenced, not copied: a change to the block changes
   * every test case that uses it. Such a step has no `actionId`; `expandBlocks` inlines the block before a run.
   */
  blockId?: string;
  step: number;
  /** What the tester did, in plain words. */
  action: string;
  /** What should happen. This is the assertion; the reviewer fixes it when it is wrong. */
  expected: string;
  /** Machine-checkable form of `expected`, when there is one. */
  assertion: CheckpointKind | null;
  /** Text, path or number the assertion compares against. Empty for visible/hidden/enabled. */
  assertValue: string;
  /** Kind `table` only: the table check. `assertValue` then holds a readable summary and is never used to run it. */
  table?: TableSpec;
  /** Kind `pdf` only: the PDF check. `assertValue` then holds a readable summary and is never used to run it. */
  pdf?: PdfSpec;
  target: string;
  /** The target selector is position-based and may break when the layout changes. */
  fragile?: boolean;
  /** Iframe the target lives in. */
  frameSelector?: string;
  /** What was actually seen while recording. Read-only evidence. */
  observed: string;
  validation: StepValidation;
  included: boolean;
  /**
   * The step happens on some runs only (a KYC prompt, a survey, a promo shown to some users). The replay does it
   * when its element shows up and skips it otherwise, instead of failing.
   */
  optional?: boolean;
  /**
   * The recorder was not sure this click was meant (nothing marked the element as a control and the page showed no
   * effect). It is also `optional` until a reviewer keeps it, so the replay skips it when the element is gone.
   */
  unsureClick?: true;
  /** Seconds this step may take when the app is slow (see waits.ts). Absent: the usual timeouts. */
  timeoutSec?: number;
  /** `timeoutSec` is a pause before the step, always waited out, and not only the longest it may take. */
  waitFixed?: boolean;
  /** A library step: its words and check are used instead of those of the one step in its block. */
  ownCheck?: boolean;
  /**
   * The step is an If: its check is a condition, evaluated without failing the test, that chooses which steps run
   * next (see branches.ts). It has no `actionId`.
   */
  decision?: boolean;
  /** The step runs only on this side of an earlier If step. */
  branch?: { decisionId: string; path: 'then' | 'else' };
  /** The reviewer changed the generated text. */
  edited: boolean;
}

/**
 * The recording a test case was written from, copied when it is authorized. Regression runs read this,
 * so an authorized test case keeps working after the 25-run recording history rolls over.
 */
export interface TestCaseRecording {
  session: RecordingSession;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
}

export interface TestCase {
  id: string;
  sessionId: string;
  title: string;
  objective: string;
  preconditions: string;
  steps: TestCaseStep[];
  status: TestCaseStatus;
  generatedAt: number;
  /** Which version of the generator wrote the steps, so an untouched draft can be refreshed after improvements. */
  generatorVersion?: number;
  /** A person moved, copied or deleted steps, so the draft is no longer the generator's and is never rebuilt. */
  restructured?: boolean;
  submittedBy?: string;
  submittedAt?: number;
  reviewer?: string;
  decidedAt?: number;
  reviewComment?: string;
  /** The author confirmed the expected results against the spec / acceptance criteria. */
  authorChecked?: boolean;
  /** The test engineer confirmed the same before authorizing. */
  reviewerChecked?: boolean;
  /** Snapshot of the recording, written when the test case is authorized. */
  recording?: TestCaseRecording;

  // Team review (signed in). A test case without `workspaceId` lives on this computer only.
  /** The workspace it was submitted to. Review then runs on the server and names real accounts. */
  workspaceId?: string;
  authorId?: string;
  reviewerId?: string;
  /** Approvals given in the current review round, when the workspace asks for more than one. */
  approvals?: TestCaseApproval[];
  approvalsNeeded?: number;
  /** Review round on the server; each submit starts a new one. */
  round?: number;
  /** A decision sent from this computer that the server has not confirmed yet. */
  pendingDecision?: ReviewDecision;
  /** The server's updated_at of the copy last applied here. */
  remoteUpdatedAt?: string;
  /** Optimistic concurrency revision token on the server. */
  revision?: number;
  /** The currently approved/runnable snapshot while a new draft revision is being edited or reviewed. */
  publishedSnapshot?: {
    revision: number;
    title: string;
    objective?: string;
    preconditions?: string;
    steps: TestCaseStep[];
    dataSets?: TestDataRow[];
    recording?: TestCaseRecording;
    recordingPath?: string;
  };
  /** True when the user edited this draft locally and those edits have not been pushed to the server yet. */
  dirtyLocal?: boolean;
  /** Recording kept as a file in the workspace bucket and not downloaded yet. */
  recordingPath?: string;
  /** One journey, many values: the test runs once per enabled row (see dataSets.ts). */
  dataSets?: TestDataRow[];
}

/** One run of a test case with other typed values, and for a negative path, another expectation. */
export interface TestDataRow {
  id: string;
  /** "Invalid PAN". */
  name: string;
  enabled: boolean;
  /** Keyed by the actionId of the input step; a missing or empty value keeps the recorded one. */
  values: Record<string, string>;
  /** Negative paths: the expectation that replaces the step's own, and where the row ends. */
  outcome?: TestDataOutcome;
  /** Action ids whose value was removed when the test case was shared; a run must be given it. */
  redacted?: string[];
}

export interface TestDataOutcome {
  stepId: string;
  assertion: CheckpointKind;
  value: string;
  /** The steps after this one do not apply to the row (the journey ends at the error). */
  stopAfter: boolean;
}

/** What a reviewer can do with a submitted test case. Sending back returns it to its author as a draft. */
export type ReviewDecision = 'approved' | 'rejected' | 'sent_back';

export interface TestCaseApproval {
  userId: string;
  name: string;
  at: number;
}
