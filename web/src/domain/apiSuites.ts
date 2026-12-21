import { roleAllows, type SuiteDefinition, type SuiteStep } from '@bhramastra/api-contracts';
import type { WorkspaceRole } from './workspace';

export interface ApiSuiteSummary {
  id: string;
  name: string;
  headRevision: number;
  approvedRevision: number | null;
  stepCount: number;
  rowCount: number;
  updatedAt: string;
  updatedByName: string | null;
}

/** A suite opened at one revision. `definition` is null when this Console cannot read what was saved. */
export interface OpenedApiSuite {
  id: string;
  name: string;
  revision: number;
  headRevision: number;
  approvedRevision: number | null;
  contentHash: string;
  definition: SuiteDefinition | null;
  /** Steps whose request was deleted. They stay in the suite, flagged. */
  missingSteps: string[];
  createdAt: string;
  createdByName: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
}

export interface ApiSuiteRevision {
  revision: number;
  contentHash: string;
  stepCount: number;
  rowCount: number;
  createdAt: string;
  createdByName: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
}

export type ApiSuiteSaveOutcome =
  | { status: 'saved' | 'unchanged'; suite: OpenedApiSuite }
  /** Someone saved first. `head` is their version. */
  | { status: 'conflict'; head: OpenedApiSuite };

/** Moves one step up (-1) or down (1). Returns the same array when there is nowhere to go. */
export function moveStep(steps: readonly SuiteStep[], index: number, by: -1 | 1): SuiteStep[] {
  const to = index + by;
  if (index < 0 || index >= steps.length || to < 0 || to >= steps.length) return steps as SuiteStep[];
  const next = [...steps];
  const [moved] = next.splice(index, 1);
  next.splice(to, 0, moved!);
  return next;
}

export function newStepId(taken: readonly string[]): string {
  const used = new Set(taken);
  for (let n = used.size + 1; ; n++) if (!used.has(`step-${n}`)) return `step-${n}`;
}

/** The line above a suite that tells the editor which revision CI would run. Null when there is nothing to say. */
export function approvalBanner(suite: Pick<OpenedApiSuite, 'revision' | 'approvedRevision'>): string | null {
  const { revision, approvedRevision } = suite;
  if (approvedRevision === null) return 'No revision is approved yet, so CI and schedules cannot run this suite.';
  if (revision === approvedRevision) return null;
  return revision > approvedRevision
    ? `Approved revision ${approvedRevision}, you are editing revision ${revision}.`
    : `Approved revision ${approvedRevision}, you are looking at the older revision ${revision}.`;
}

/** Whether to show Approve. The database decides in the end (it also refuses the author of the revision). */
export function canApproveSuite(role: WorkspaceRole, suite: Pick<OpenedApiSuite, 'revision' | 'approvedRevision'>): boolean {
  return roleAllows(role, 'suite.approve') && suite.revision !== suite.approvedRevision;
}

export function flaggedStepIds(suite: Pick<OpenedApiSuite, 'missingSteps'>): Set<string> {
  return new Set(suite.missingSteps);
}
