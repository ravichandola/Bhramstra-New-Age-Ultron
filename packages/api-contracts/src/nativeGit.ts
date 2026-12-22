import { z } from 'zod';

/** Limits for Native Git workspace repositories, diffs, and pull request workflows. */
export const NATIVE_GIT_LIMITS = {
  maxFiles: 500,
  maxFileBytes: 512_000,
  maxCommits: 250,
  maxBranches: 100,
  maxPullRequests: 200,
  maxReviewsPerPr: 100,
  maxPipelineRunsPerPr: 30,
  maxBranchNameChars: 120,
  maxCommitMessageChars: 300,
  maxPrTitleChars: 200,
  maxPrBodyChars: 4_000,
  maxPathChars: 240,
  maxDiffLines: 1_500,
  maxRepoNameChars: 120,
} as const;

export const gitProviderSchema = z.enum(['github', 'gitlab', 'azure_repos']);
export type GitProvider = z.infer<typeof gitProviderSchema>;

export const gitFileFormatSchema = z.enum(['json', 'yaml']);
export type GitFileFormat = z.infer<typeof gitFileFormatSchema>;

export const gitFileKindSchema = z.enum([
  'config',
  'request',
  'collection',
  'spec',
  'suite',
  'environment',
]);
export type GitFileKind = z.infer<typeof gitFileKindSchema>;

/**
 * Remote provider configuration persisted per workspace.
 * Access tokens are NEVER part of this schema — they stay in session memory only.
 */
export const gitRemoteConfigSchema = z.strictObject({
  provider: gitProviderSchema,
  remoteUrl: z.string().trim().min(1).max(500),
  ownerOrOrg: z.string().trim().min(1).max(160),
  /** Azure DevOps project or nested GitLab group path, when applicable. */
  project: z.string().trim().max(160).optional(),
  repository: z.string().trim().min(1).max(160),
  defaultBranch: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars),
  basePath: z.string().trim().min(1).max(160),
  /** Optional API endpoint override for GitHub Enterprise, self-hosted GitLab, or Azure DevOps Server. */
  apiBaseUrl: z.string().trim().max(500).optional(),
  connectedAt: z.iso.datetime(),
  lastSyncedAt: z.iso.datetime().nullable(),
});
export type GitRemoteConfig = z.infer<typeof gitRemoteConfigSchema>;

export const gitWorkingFileSchema = z.strictObject({
  path: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxPathChars),
  kind: gitFileKindSchema,
  format: gitFileFormatSchema,
  content: z.string().max(NATIVE_GIT_LIMITS.maxFileBytes),
  updatedAt: z.iso.datetime(),
});
export type GitWorkingFile = z.infer<typeof gitWorkingFileSchema>;

export const gitFileSnapshotSchema = z.strictObject({
  path: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxPathChars),
  kind: gitFileKindSchema,
  format: gitFileFormatSchema,
  content: z.string().max(NATIVE_GIT_LIMITS.maxFileBytes),
  hash: z.string().min(8).max(128),
});
export type GitFileSnapshot = z.infer<typeof gitFileSnapshotSchema>;

export const gitBranchSchema = z.strictObject({
  name: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars),
  headCommitId: z.string().min(7).max(64),
  baseBranch: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars).nullable(),
  isProtected: z.boolean(),
  createdAt: z.iso.datetime(),
  createdByName: z.string().trim().min(1).max(120),
});
export type GitBranch = z.infer<typeof gitBranchSchema>;

export const gitCommitSchema = z.strictObject({
  id: z.string().min(7).max(64),
  shortSha: z.string().min(7).max(12),
  message: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxCommitMessageChars),
  authorName: z.string().trim().min(1).max(120),
  authorEmail: z.string().trim().max(200),
  createdAt: z.iso.datetime(),
  parentIds: z.array(z.string().min(7).max(64)).max(2),
  branch: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars),
  changedPaths: z.array(z.string().min(1).max(NATIVE_GIT_LIMITS.maxPathChars)).max(NATIVE_GIT_LIMITS.maxFiles),
  isRevert: z.boolean().optional(),
  revertedCommitId: z.string().min(7).max(64).optional(),
  files: z.record(z.string(), gitFileSnapshotSchema),
});
export type GitCommit = z.infer<typeof gitCommitSchema>;

export const gitChangeStatusSchema = z.enum(['added', 'modified', 'deleted', 'unchanged']);
export type GitChangeStatus = z.infer<typeof gitChangeStatusSchema>;

export const gitDiffLineSchema = z.strictObject({
  type: z.enum(['context', 'added', 'removed']),
  oldLine: z.int().min(1).nullable(),
  newLine: z.int().min(1).nullable(),
  text: z.string(),
});
export type GitDiffLine = z.infer<typeof gitDiffLineSchema>;

export const gitFileDiffSchema = z.strictObject({
  path: z.string(),
  status: gitChangeStatusSchema,
  format: gitFileFormatSchema,
  kind: gitFileKindSchema,
  additions: z.int().nonnegative(),
  deletions: z.int().nonnegative(),
  lines: z.array(gitDiffLineSchema),
  truncated: z.boolean(),
});
export type GitFileDiff = z.infer<typeof gitFileDiffSchema>;

export const gitDiffSummarySchema = z.strictObject({
  fromLabel: z.string(),
  toLabel: z.string(),
  added: z.int().nonnegative(),
  modified: z.int().nonnegative(),
  deleted: z.int().nonnegative(),
  totalAdditions: z.int().nonnegative(),
  totalDeletions: z.int().nonnegative(),
  files: z.array(gitFileDiffSchema),
});
export type GitDiffSummary = z.infer<typeof gitDiffSummarySchema>;

export const gitSecretFindingSchema = z.strictObject({
  path: z.string(),
  key: z.string(),
  line: z.int().min(1).nullable(),
  /** Describes the issue without ever repeating the secret value. */
  reason: z.string(),
});
export type GitSecretFinding = z.infer<typeof gitSecretFindingSchema>;

export const gitPullRequestStatusSchema = z.enum([
  'open',
  'approved',
  'changes_requested',
  'merged',
  'closed',
]);
export type GitPullRequestStatus = z.infer<typeof gitPullRequestStatusSchema>;

export const gitReviewDecisionSchema = z.enum(['comment', 'approve', 'request_changes']);
export type GitReviewDecision = z.infer<typeof gitReviewDecisionSchema>;

export const gitReviewSchema = z.strictObject({
  id: z.string().min(1).max(64),
  reviewerName: z.string().trim().min(1).max(120),
  decision: gitReviewDecisionSchema,
  comment: z.string().trim().max(2_000),
  createdAt: z.iso.datetime(),
});
export type GitReview = z.infer<typeof gitReviewSchema>;

export const gitPipelineStepStatusSchema = z.enum(['passed', 'failed', 'skipped']);
export type GitPipelineStepStatus = z.infer<typeof gitPipelineStepStatusSchema>;

export const gitPipelineStepSchema = z.strictObject({
  name: z.string().min(1).max(120),
  status: gitPipelineStepStatusSchema,
  durationMs: z.int().nonnegative(),
  summary: z.string().max(400),
});
export type GitPipelineStep = z.infer<typeof gitPipelineStepSchema>;

export const gitPipelineRunSchema = z.strictObject({
  id: z.string().min(1).max(64),
  trigger: z.enum(['pull_request', 'merge', 'manual']),
  commitId: z.string().min(7).max(64),
  branch: z.string().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars),
  status: z.enum(['passed', 'failed']),
  startedAt: z.iso.datetime(),
  durationMs: z.int().nonnegative(),
  steps: z.array(gitPipelineStepSchema).max(20),
});
export type GitPipelineRun = z.infer<typeof gitPipelineRunSchema>;

export const gitPullRequestSchema = z.strictObject({
  id: z.string().min(1).max(64),
  number: z.int().min(1),
  title: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxPrTitleChars),
  description: z.string().max(NATIVE_GIT_LIMITS.maxPrBodyChars),
  sourceBranch: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars),
  targetBranch: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars),
  status: gitPullRequestStatusSchema,
  authorName: z.string().trim().min(1).max(120),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  mergedAt: z.iso.datetime().nullable(),
  mergeCommitId: z.string().min(7).max(64).nullable(),
  remoteUrl: z.string().max(600).nullable(),
  reviews: z.array(gitReviewSchema).max(NATIVE_GIT_LIMITS.maxReviewsPerPr),
  pipelineRuns: z.array(gitPipelineRunSchema).max(NATIVE_GIT_LIMITS.maxPipelineRunsPerPr),
});
export type GitPullRequest = z.infer<typeof gitPullRequestSchema>;

export const gitRepositorySchema = z.strictObject({
  id: z.string().min(1).max(80),
  workspaceId: z.string().min(1).max(80),
  name: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxRepoNameChars),
  defaultBranch: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars),
  currentBranch: z.string().trim().min(1).max(NATIVE_GIT_LIMITS.maxBranchNameChars),
  remote: gitRemoteConfigSchema.nullable(),
  branches: z.array(gitBranchSchema).max(NATIVE_GIT_LIMITS.maxBranches),
  commits: z.array(gitCommitSchema).max(NATIVE_GIT_LIMITS.maxCommits),
  workingFiles: z.record(z.string(), gitWorkingFileSchema),
  pullRequests: z.array(gitPullRequestSchema).max(NATIVE_GIT_LIMITS.maxPullRequests),
  nextPrNumber: z.int().min(1),
  updatedAt: z.iso.datetime(),
});
export type GitRepository = z.infer<typeof gitRepositorySchema>;
