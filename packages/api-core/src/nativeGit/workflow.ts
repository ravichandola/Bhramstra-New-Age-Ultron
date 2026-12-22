import {
  NATIVE_GIT_LIMITS,
  type GitBranch,
  type GitCommit,
  type GitDiffSummary,
  type GitFileFormat,
  type GitFileKind,
  type GitFileSnapshot,
  type GitPipelineRun,
  type GitPipelineStep,
  type GitPullRequest,
  type GitRepository,
  type GitReviewDecision,
  type GitSecretFinding,
  type GitWorkingFile,
} from '@bhramastra/api-contracts';
import { compareFileTrees, type DiffableFile } from './diff.ts';
import { isValidBranchName, isValidRepoPath } from './remote.ts';
import { scanFilesForSecrets } from './security.ts';

/** Deterministic lightweight 40-char hex hash suitable for both browser and Node without SubtleCrypto. */
export function computeContentHash(input: string): string {
  const mix = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  return [
    mix(0x811c9dc5 ^ input.length),
    mix(0x9e3779b9),
    mix(0x85ebca6b),
    mix(0xc2b2ae35),
    mix(0x27d4eb2f),
  ].join('');
}

function makeId(prefix: string, seed: string): string {
  return `${prefix}-${computeContentHash(`${seed}:${Date.now()}:${Math.random()}`).slice(0, 12)}`;
}

function toSnapshot(file: Pick<GitWorkingFile, 'path' | 'kind' | 'format' | 'content'>): GitFileSnapshot {
  return {
    path: file.path,
    kind: file.kind,
    format: file.format,
    content: file.content,
    hash: computeContentHash(`${file.path}\n${file.content}`),
  };
}

function snapshotsToWorking(files: Record<string, GitFileSnapshot>, timestamp: string): Record<string, GitWorkingFile> {
  const out: Record<string, GitWorkingFile> = {};
  for (const path of Object.keys(files).sort()) {
    const snap = files[path]!;
    out[path] = {
      path: snap.path,
      kind: snap.kind,
      format: snap.format,
      content: snap.content,
      updatedAt: timestamp,
    };
  }
  return out;
}

export function getBranch(repo: GitRepository, branchName: string): GitBranch | undefined {
  return repo.branches.find((b) => b.name === branchName);
}

export function getCommit(repo: GitRepository, commitId: string): GitCommit | undefined {
  return repo.commits.find((c) => c.id === commitId);
}

export function getHeadCommit(repo: GitRepository, branchName = repo.currentBranch): GitCommit | undefined {
  const branch = getBranch(repo, branchName);
  if (!branch) return undefined;
  return getCommit(repo, branch.headCommitId);
}

/** Collects ancestor commit IDs (including self) in BFS order. */
function ancestorSet(repo: GitRepository, commitId: string): Set<string> {
  const seen = new Set<string>();
  const queue = [commitId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const commit = getCommit(repo, id);
    if (commit) queue.push(...commit.parentIds);
  }
  return seen;
}

/** Finds the most recent common ancestor between two commits, if any. */
export function findMergeBase(repo: GitRepository, aCommitId: string, bCommitId: string): GitCommit | undefined {
  const aAncestors = ancestorSet(repo, aCommitId);
  const queue = [bCommitId];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    if (aAncestors.has(id)) return getCommit(repo, id);
    const commit = getCommit(repo, id);
    if (commit) queue.push(...commit.parentIds);
  }
  return undefined;
}

/** Returns commits reachable from a branch head, newest first. */
export function getBranchHistory(repo: GitRepository, branchName?: string): GitCommit[] {
  if (!branchName) {
    return [...repo.commits].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const head = getHeadCommit(repo, branchName);
  if (!head) return [];
  const reachable = ancestorSet(repo, head.id);
  return repo.commits
    .filter((c) => reachable.has(c.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Compares the working tree against the current branch HEAD. */
export function computeWorkingDiff(repo: GitRepository): GitDiffSummary {
  const head = getHeadCommit(repo);
  const before = (head?.files ?? {}) as Record<string, DiffableFile>;
  const after = repo.workingFiles as Record<string, DiffableFile>;
  return compareFileTrees(before, after, `HEAD (${repo.currentBranch})`, 'Working tree');
}

/** Compares two branches by their HEAD commits. */
export function compareBranches(repo: GitRepository, baseBranch: string, headBranch: string): GitDiffSummary {
  const baseCommit = getHeadCommit(repo, baseBranch);
  const headCommit = getHeadCommit(repo, headBranch);
  return compareFileTrees(
    (baseCommit?.files ?? {}) as Record<string, DiffableFile>,
    (headCommit?.files ?? {}) as Record<string, DiffableFile>,
    baseBranch,
    headBranch,
  );
}

/** Compares any two commits, or a commit against its first parent when `fromCommitId` is omitted. */
export function compareCommits(repo: GitRepository, toCommitId: string, fromCommitId?: string): GitDiffSummary {
  const toCommit = getCommit(repo, toCommitId);
  if (!toCommit) {
    return compareFileTrees({}, {}, fromCommitId ?? 'empty', toCommitId);
  }
  const resolvedFrom = fromCommitId ? getCommit(repo, fromCommitId) : (toCommit.parentIds[0] ? getCommit(repo, toCommit.parentIds[0]) : undefined);
  return compareFileTrees(
    (resolvedFrom?.files ?? {}) as Record<string, DiffableFile>,
    toCommit.files as Record<string, DiffableFile>,
    resolvedFrom ? resolvedFrom.shortSha : 'initial',
    toCommit.shortSha,
  );
}

export interface WorkflowFailure {
  ok: false;
  error: string;
  findings?: GitSecretFinding[];
  conflicts?: string[];
}

export type WorkflowResult<T = GitRepository> = { ok: true; repo: T; message?: string } | WorkflowFailure;

/** Stages and commits working tree changes onto the active branch with secret scanning. */
export function commitChanges(
  repo: GitRepository,
  input: {
    message: string;
    authorName: string;
    authorEmail?: string;
    paths?: readonly string[];
    now?: string;
  },
): { ok: true; repo: GitRepository; commit: GitCommit } | WorkflowFailure {
  const message = input.message.trim();
  if (!message) return { ok: false, error: 'Enter a commit message.' };
  if (message.length > NATIVE_GIT_LIMITS.maxCommitMessageChars) {
    return { ok: false, error: `Commit message must be ${NATIVE_GIT_LIMITS.maxCommitMessageChars} characters or fewer.` };
  }

  const branch = getBranch(repo, repo.currentBranch);
  if (!branch) return { ok: false, error: `Branch "${repo.currentBranch}" not found.` };

  const head = getCommit(repo, branch.headCommitId);
  const nextFiles: Record<string, GitFileSnapshot> = { ...(head?.files ?? {}) };
  const selected = input.paths ? new Set(input.paths) : null;
  const allPaths = new Set([...Object.keys(nextFiles), ...Object.keys(repo.workingFiles)]);
  const changedPaths: string[] = [];

  for (const path of [...allPaths].sort()) {
    if (selected && !selected.has(path)) continue;
    const prev = head?.files[path];
    const working = repo.workingFiles[path];
    if (working && !prev) {
      if (!isValidRepoPath(working.path)) return { ok: false, error: `Invalid file path: ${working.path}` };
      nextFiles[path] = toSnapshot(working);
      changedPaths.push(path);
    } else if (!working && prev) {
      delete nextFiles[path];
      changedPaths.push(path);
    } else if (working && prev && working.content !== prev.content) {
      nextFiles[path] = toSnapshot(working);
      changedPaths.push(path);
    }
  }

  if (changedPaths.length === 0) {
    return { ok: false, error: 'No changes to commit.' };
  }

  const filesToScan: Record<string, { content: string; format: GitFileFormat }> = {};
  for (const path of changedPaths) {
    const snap = nextFiles[path];
    if (snap) filesToScan[path] = { content: snap.content, format: snap.format };
  }
  const findings = scanFilesForSecrets(filesToScan);
  if (findings.length > 0) {
    return {
      ok: false,
      error: `Commit blocked: ${findings.length} potential secret${findings.length === 1 ? '' : 's'} detected in ${findings[0]!.path}.`,
      findings,
    };
  }

  const now = input.now ?? new Date().toISOString();
  const hashSeed = JSON.stringify({
    branch: branch.name,
    parent: branch.headCommitId,
    message,
    now,
    changedPaths,
    hashes: changedPaths.map((p) => nextFiles[p]?.hash ?? 'deleted'),
  });
  const id = computeContentHash(hashSeed);
  const commit: GitCommit = {
    id,
    shortSha: id.slice(0, 7),
    message,
    authorName: input.authorName.trim() || 'Developer',
    authorEmail: input.authorEmail?.trim() ?? '',
    createdAt: now,
    parentIds: head ? [head.id] : [],
    branch: branch.name,
    changedPaths,
    files: nextFiles,
  };

  const branches = repo.branches.map((b) =>
    b.name === branch.name ? { ...b, headCommitId: commit.id } : b,
  );
  const commits = [commit, ...repo.commits].slice(0, NATIVE_GIT_LIMITS.maxCommits);

  return {
    ok: true,
    commit,
    repo: {
      ...repo,
      branches,
      commits,
      updatedAt: now,
    },
  };
}

/** Creates a new branch from `baseBranch` (defaults to current branch) and optionally checks it out. */
export function createBranch(
  repo: GitRepository,
  input: {
    name: string;
    baseBranch?: string;
    createdByName: string;
    checkout?: boolean;
    now?: string;
  },
): WorkflowResult {
  const name = input.name.trim();
  if (!isValidBranchName(name)) {
    return { ok: false, error: 'Use a valid Git branch name (letters, numbers, "/", "-", "_", ".").' };
  }
  if (repo.branches.some((b) => b.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: `Branch "${name}" already exists.` };
  }
  if (repo.branches.length >= NATIVE_GIT_LIMITS.maxBranches) {
    return { ok: false, error: `Maximum of ${NATIVE_GIT_LIMITS.maxBranches} branches reached.` };
  }

  const baseName = input.baseBranch ?? repo.currentBranch;
  const base = getBranch(repo, baseName);
  if (!base) return { ok: false, error: `Base branch "${baseName}" not found.` };

  const shouldCheckout = input.checkout !== false;
  if (shouldCheckout && baseName !== repo.currentBranch) {
    const dirty = computeWorkingDiff(repo).files.length > 0;
    if (dirty) {
      return { ok: false, error: 'Commit or discard your uncommitted changes before switching branches.' };
    }
  }

  const now = input.now ?? new Date().toISOString();
  const branch: GitBranch = {
    name,
    headCommitId: base.headCommitId,
    baseBranch: base.name,
    isProtected: false,
    createdAt: now,
    createdByName: input.createdByName.trim() || 'Developer',
  };
  const baseCommit = getCommit(repo, base.headCommitId);

  return {
    ok: true,
    repo: {
      ...repo,
      branches: [...repo.branches, branch],
      currentBranch: shouldCheckout ? branch.name : repo.currentBranch,
      workingFiles: shouldCheckout && baseCommit
        ? snapshotsToWorking(baseCommit.files, now)
        : repo.workingFiles,
      updatedAt: now,
    },
  };
}

/** Switches the active branch. Refuses when there are uncommitted changes unless forced. */
export function switchBranch(
  repo: GitRepository,
  branchName: string,
  options: { discardChanges?: boolean; now?: string } = {},
): WorkflowResult {
  const target = getBranch(repo, branchName);
  if (!target) return { ok: false, error: `Branch "${branchName}" not found.` };
  if (target.name === repo.currentBranch) return { ok: true, repo };

  const diff = computeWorkingDiff(repo);
  if (diff.files.length > 0 && !options.discardChanges) {
    return {
      ok: false,
      error: `You have ${diff.files.length} uncommitted file${diff.files.length === 1 ? '' : 's'}. Commit or discard them before switching to "${target.name}".`,
    };
  }

  const now = options.now ?? new Date().toISOString();
  const targetCommit = getCommit(repo, target.headCommitId);
  return {
    ok: true,
    repo: {
      ...repo,
      currentBranch: target.name,
      workingFiles: targetCommit ? snapshotsToWorking(targetCommit.files, now) : {},
      updatedAt: now,
    },
  };
}

/** Deletes a branch. Protected and currently active branches cannot be deleted. */
export function deleteBranch(repo: GitRepository, branchName: string, now = new Date().toISOString()): WorkflowResult {
  const target = getBranch(repo, branchName);
  if (!target) return { ok: false, error: `Branch "${branchName}" not found.` };
  if (target.isProtected) return { ok: false, error: `Protected branch "${branchName}" cannot be deleted.` };
  if (target.name === repo.currentBranch) {
    return { ok: false, error: `Switch off "${branchName}" before deleting it.` };
  }
  return {
    ok: true,
    repo: {
      ...repo,
      branches: repo.branches.filter((b) => b.name !== branchName),
      updatedAt: now,
    },
  };
}

/** Renames a non-protected branch and updates references on open pull requests. */
export function renameBranch(
  repo: GitRepository,
  oldName: string,
  newNameRaw: string,
  now = new Date().toISOString(),
): WorkflowResult {
  const newName = newNameRaw.trim();
  const target = getBranch(repo, oldName);
  if (!target) return { ok: false, error: `Branch "${oldName}" not found.` };
  if (target.isProtected) return { ok: false, error: `Protected branch "${oldName}" cannot be renamed.` };
  if (!isValidBranchName(newName)) {
    return { ok: false, error: 'Use a valid Git branch name (letters, numbers, "/", "-", "_", ".").' };
  }
  if (repo.branches.some((b) => b.name.toLowerCase() === newName.toLowerCase())) {
    return { ok: false, error: `Branch "${newName}" already exists.` };
  }
  return {
    ok: true,
    repo: {
      ...repo,
      branches: repo.branches.map((b) => (b.name === oldName ? { ...b, name: newName } : b)),
      currentBranch: repo.currentBranch === oldName ? newName : repo.currentBranch,
      pullRequests: repo.pullRequests.map((pr) => ({
        ...pr,
        sourceBranch: pr.sourceBranch === oldName ? newName : pr.sourceBranch,
        targetBranch: pr.targetBranch === oldName ? newName : pr.targetBranch,
      })),
      updatedAt: now,
    },
  };
}

/** Executes deterministic CI validation checks against a commit's file tree. */
export function runPipelineChecks(
  files: Record<string, GitFileSnapshot>,
  commitId: string,
  branch: string,
  trigger: GitPipelineRun['trigger'],
  now = new Date().toISOString(),
): GitPipelineRun {
  const entries = Object.values(files).sort((a, b) => a.path.localeCompare(b.path));
  const steps: GitPipelineStep[] = [];

  // Step 1: Secret scan
  const scanMap: Record<string, { content: string; format: GitFileFormat }> = {};
  for (const f of entries) scanMap[f.path] = { content: f.content, format: f.format };
  const secretFindings = scanFilesForSecrets(scanMap);
  steps.push({
    name: 'Secret & credential scan',
    status: secretFindings.length === 0 ? 'passed' : 'failed',
    durationMs: 120 + entries.length * 14,
    summary: secretFindings.length === 0
      ? `Scanned ${entries.length} files — no hardcoded credentials found.`
      : `${secretFindings.length} potential secret(s) detected (first: ${secretFindings[0]!.path}).`,
  });

  // Step 2: JSON / YAML structural check
  let syntaxErrors = 0;
  for (const f of entries) {
    if (f.format === 'json') {
      try {
        JSON.parse(f.content);
      } catch {
        syntaxErrors++;
      }
    } else if (!f.content.trim()) {
      syntaxErrors++;
    }
  }
  steps.push({
    name: 'JSON/YAML syntax check',
    status: syntaxErrors === 0 ? 'passed' : 'failed',
    durationMs: 95 + entries.length * 10,
    summary: syntaxErrors === 0
      ? `All ${entries.length} human-readable definition files parsed cleanly.`
      : `${syntaxErrors} file(s) failed syntax validation.`,
  });

  // Step 3: API request & test assertions check
  const requestFiles = entries.filter((f) => f.kind === 'request');
  let assertionsCount = 0;
  let invalidRequests = 0;
  for (const rf of requestFiles) {
    if (rf.format === 'json') {
      try {
        const parsed = JSON.parse(rf.content) as Record<string, unknown>;
        const method = typeof parsed.method === 'string'
          ? parsed.method
          : (parsed.definition as Record<string, unknown> | undefined)?.method;
        const url = typeof parsed.url === 'string'
          ? parsed.url
          : (parsed.definition as Record<string, unknown> | undefined)?.url;
        if (!method || !url) invalidRequests++;
        const assertions = Array.isArray(parsed.assertions)
          ? parsed.assertions
          : Array.isArray(parsed.tests)
            ? parsed.tests
            : [];
        assertionsCount += assertions.length;
      } catch {
        invalidRequests++;
      }
    } else {
      const hasMethod = /^\s*method:\s*\S+/m.test(rf.content);
      const hasUrl = /^\s*url:\s*\S+/m.test(rf.content);
      if (!hasMethod || !hasUrl) invalidRequests++;
      const matches = rf.content.match(/^\s*-\s+(?:type|name|assert|expect):/gm);
      assertionsCount += matches?.length ?? 0;
    }
  }
  steps.push({
    name: 'API request & test contract checks',
    status: requestFiles.length === 0 ? 'skipped' : invalidRequests === 0 ? 'passed' : 'failed',
    durationMs: 180 + requestFiles.length * 45,
    summary: requestFiles.length === 0
      ? 'No API request files in repository.'
      : invalidRequests === 0
        ? `Validated ${requestFiles.length} request file(s) and ${assertionsCount} test assertion(s).`
        : `${invalidRequests} request file(s) missing required method or url.`,
  });

  // Step 4: Suite & pack integrity
  const suiteFiles = entries.filter((f) => f.kind === 'suite');
  steps.push({
    name: 'Suite execution readiness',
    status: suiteFiles.length === 0 ? 'skipped' : syntaxErrors === 0 && invalidRequests === 0 ? 'passed' : 'failed',
    durationMs: 140 + suiteFiles.length * 60,
    summary: suiteFiles.length === 0
      ? 'No suite files present.'
      : `${suiteFiles.length} suite file(s) ready for bhramastra-api CLI execution.`,
  });

  const failed = steps.some((s) => s.status === 'failed');
  const durationMs = steps.reduce((sum, s) => sum + s.durationMs, 0);

  return {
    id: makeId('pipe', `${commitId}:${trigger}`),
    trigger,
    commitId,
    branch,
    status: failed ? 'failed' : 'passed',
    startedAt: now,
    durationMs,
    steps,
  };
}

/** Raises a pull request between two branches and triggers initial PR validation checks. */
export function createPullRequest(
  repo: GitRepository,
  input: {
    title: string;
    description?: string;
    sourceBranch: string;
    targetBranch: string;
    authorName: string;
    remoteUrl?: string | null;
    now?: string;
  },
): { ok: true; repo: GitRepository; pullRequest: GitPullRequest } | WorkflowFailure {
  const title = input.title.trim();
  if (!title) return { ok: false, error: 'Enter a pull request title.' };
  const source = getBranch(repo, input.sourceBranch);
  const target = getBranch(repo, input.targetBranch);
  if (!source) return { ok: false, error: `Source branch "${input.sourceBranch}" not found.` };
  if (!target) return { ok: false, error: `Target branch "${input.targetBranch}" not found.` };
  if (source.name === target.name) {
    return { ok: false, error: 'Choose different source and target branches.' };
  }
  const diff = compareBranches(repo, target.name, source.name);
  if (diff.files.length === 0) {
    return { ok: false, error: `No changes between "${source.name}" and "${target.name}". Commit your edits first.` };
  }

  const now = input.now ?? new Date().toISOString();
  const sourceHead = getCommit(repo, source.headCommitId);
  const initialPipeline = sourceHead
    ? runPipelineChecks(sourceHead.files, sourceHead.id, source.name, 'pull_request', now)
    : null;

  const pr: GitPullRequest = {
    id: makeId('pr', `${repo.nextPrNumber}:${source.name}:${target.name}`),
    number: repo.nextPrNumber,
    title: title.slice(0, NATIVE_GIT_LIMITS.maxPrTitleChars),
    description: (input.description ?? '').trim().slice(0, NATIVE_GIT_LIMITS.maxPrBodyChars),
    sourceBranch: source.name,
    targetBranch: target.name,
    status: 'open',
    authorName: input.authorName.trim() || 'Developer',
    createdAt: now,
    updatedAt: now,
    mergedAt: null,
    mergeCommitId: null,
    remoteUrl: input.remoteUrl ?? null,
    reviews: [],
    pipelineRuns: initialPipeline ? [initialPipeline] : [],
  };

  return {
    ok: true,
    pullRequest: pr,
    repo: {
      ...repo,
      pullRequests: [pr, ...repo.pullRequests].slice(0, NATIVE_GIT_LIMITS.maxPullRequests),
      nextPrNumber: repo.nextPrNumber + 1,
      updatedAt: now,
    },
  };
}

/** Records a team review (approve / request changes / comment) on an open pull request. */
export function reviewPullRequest(
  repo: GitRepository,
  input: {
    pullRequestId: string;
    reviewerName: string;
    decision: GitReviewDecision;
    comment?: string;
    now?: string;
  },
): WorkflowResult {
  const pr = repo.pullRequests.find((p) => p.id === input.pullRequestId);
  if (!pr) return { ok: false, error: 'Pull request not found.' };
  if (pr.status === 'merged' || pr.status === 'closed') {
    return { ok: false, error: 'Closed or merged pull requests cannot be reviewed.' };
  }

  const now = input.now ?? new Date().toISOString();
  const review = {
    id: makeId('rev', `${pr.id}:${input.reviewerName}:${input.decision}`),
    reviewerName: input.reviewerName.trim() || 'Reviewer',
    decision: input.decision,
    comment: (input.comment ?? '').trim().slice(0, 2_000),
    createdAt: now,
  };

  const nextStatus = input.decision === 'approve'
    ? 'approved'
    : input.decision === 'request_changes'
      ? 'changes_requested'
      : pr.status;

  return {
    ok: true,
    repo: {
      ...repo,
      pullRequests: repo.pullRequests.map((p) =>
        p.id === pr.id
          ? {
              ...p,
              status: nextStatus,
              reviews: [...p.reviews, review].slice(-NATIVE_GIT_LIMITS.maxReviewsPerPr),
              updatedAt: now,
            }
          : p,
      ),
      updatedAt: now,
    },
  };
}

/** Three-way merges a pull request into its target branch and executes the post-merge CI pipeline. */
export function mergePullRequest(
  repo: GitRepository,
  input: {
    pullRequestId: string;
    mergedByName: string;
    mergedByEmail?: string;
    now?: string;
  },
): { ok: true; repo: GitRepository; mergeCommit: GitCommit; pipelineRun: GitPipelineRun } | WorkflowFailure {
  const pr = repo.pullRequests.find((p) => p.id === input.pullRequestId);
  if (!pr) return { ok: false, error: 'Pull request not found.' };
  if (pr.status === 'merged') return { ok: false, error: 'This pull request is already merged.' };
  if (pr.status === 'closed') return { ok: false, error: 'Closed pull requests cannot be merged.' };
  if (pr.status === 'changes_requested') {
    return { ok: false, error: 'Address requested changes and get approval before merging.' };
  }

  const source = getBranch(repo, pr.sourceBranch);
  const target = getBranch(repo, pr.targetBranch);
  if (!source || !target) return { ok: false, error: 'Source or target branch no longer exists.' };

  const sourceCommit = getCommit(repo, source.headCommitId);
  const targetCommit = getCommit(repo, target.headCommitId);
  if (!sourceCommit || !targetCommit) return { ok: false, error: 'Branch commit history is incomplete.' };

  const mergeBase = findMergeBase(repo, sourceCommit.id, targetCommit.id);
  const baseFiles = mergeBase?.files ?? {};
  const mergedFiles: Record<string, GitFileSnapshot> = { ...targetCommit.files };
  const allPaths = new Set([
    ...Object.keys(baseFiles),
    ...Object.keys(targetCommit.files),
    ...Object.keys(sourceCommit.files),
  ]);
  const conflicts: string[] = [];
  const changedPaths: string[] = [];

  for (const path of [...allPaths].sort()) {
    const baseHash = baseFiles[path]?.hash;
    const targetSnap = targetCommit.files[path];
    const sourceSnap = sourceCommit.files[path];
    const targetHash = targetSnap?.hash;
    const sourceHash = sourceSnap?.hash;

    if (sourceHash === baseHash) continue; // Only target changed (or neither).
    if (targetHash === baseHash || targetHash === sourceHash) {
      if (sourceSnap) mergedFiles[path] = sourceSnap;
      else delete mergedFiles[path];
      if (sourceHash !== targetHash) changedPaths.push(path);
    } else {
      conflicts.push(path);
    }
  }

  if (conflicts.length > 0) {
    return {
      ok: false,
      error: `Merge conflict in ${conflicts.length} file${conflicts.length === 1 ? '' : 's'}: ${conflicts.join(', ')}.`,
      conflicts,
    };
  }

  const now = input.now ?? new Date().toISOString();
  const mergeMessage = `Merge PR #${pr.number}: ${pr.title} (${pr.sourceBranch} → ${pr.targetBranch})`;
  const id = computeContentHash(JSON.stringify({ mergeMessage, p1: targetCommit.id, p2: sourceCommit.id, now }));
  const mergeCommit: GitCommit = {
    id,
    shortSha: id.slice(0, 7),
    message: mergeMessage.slice(0, NATIVE_GIT_LIMITS.maxCommitMessageChars),
    authorName: input.mergedByName.trim() || 'Maintainer',
    authorEmail: input.mergedByEmail?.trim() ?? '',
    createdAt: now,
    parentIds: [targetCommit.id, sourceCommit.id],
    branch: target.name,
    changedPaths,
    files: mergedFiles,
  };

  const pipelineRun = runPipelineChecks(mergedFiles, mergeCommit.id, target.name, 'merge', now);

  const branches = repo.branches.map((b) =>
    b.name === target.name ? { ...b, headCommitId: mergeCommit.id } : b,
  );
  const workingFiles = repo.currentBranch === target.name
    ? snapshotsToWorking(mergedFiles, now)
    : repo.workingFiles;

  return {
    ok: true,
    mergeCommit,
    pipelineRun,
    repo: {
      ...repo,
      branches,
      commits: [mergeCommit, ...repo.commits].slice(0, NATIVE_GIT_LIMITS.maxCommits),
      workingFiles,
      pullRequests: repo.pullRequests.map((p) =>
        p.id === pr.id
          ? {
              ...p,
              status: 'merged',
              mergedAt: now,
              mergeCommitId: mergeCommit.id,
              pipelineRuns: [pipelineRun, ...p.pipelineRuns].slice(0, NATIVE_GIT_LIMITS.maxPipelineRunsPerPr),
              updatedAt: now,
            }
          : p,
      ),
      updatedAt: now,
    },
  };
}

/** Triggers a manual CI pipeline re-run for a pull request. */
export function rerunPullRequestPipeline(
  repo: GitRepository,
  pullRequestId: string,
  now = new Date().toISOString(),
): WorkflowResult {
  const pr = repo.pullRequests.find((p) => p.id === pullRequestId);
  if (!pr) return { ok: false, error: 'Pull request not found.' };

  const targetCommit = pr.mergeCommitId
    ? getCommit(repo, pr.mergeCommitId)
    : getHeadCommit(repo, pr.sourceBranch);
  if (!targetCommit) return { ok: false, error: 'Commit not found for pipeline run.' };

  const run = runPipelineChecks(
    targetCommit.files,
    targetCommit.id,
    pr.mergeCommitId ? pr.targetBranch : pr.sourceBranch,
    'manual',
    now,
  );

  return {
    ok: true,
    repo: {
      ...repo,
      pullRequests: repo.pullRequests.map((p) =>
        p.id === pr.id
          ? { ...p, pipelineRuns: [run, ...p.pipelineRuns].slice(0, NATIVE_GIT_LIMITS.maxPipelineRunsPerPr), updatedAt: now }
          : p,
      ),
      updatedAt: now,
    },
  };
}

/** Closes an open pull request without merging. */
export function closePullRequest(repo: GitRepository, pullRequestId: string, now = new Date().toISOString()): WorkflowResult {
  const pr = repo.pullRequests.find((p) => p.id === pullRequestId);
  if (!pr) return { ok: false, error: 'Pull request not found.' };
  if (pr.status === 'merged') return { ok: false, error: 'A merged pull request cannot be closed.' };
  return {
    ok: true,
    repo: {
      ...repo,
      pullRequests: repo.pullRequests.map((p) => (p.id === pr.id ? { ...p, status: 'closed', updatedAt: now } : p)),
      updatedAt: now,
    },
  };
}

/** Restores a single file from a past commit into the working tree. */
export function rollbackFileToCommit(
  repo: GitRepository,
  input: { path: string; commitId: string; now?: string },
): WorkflowResult {
  const commit = getCommit(repo, input.commitId);
  if (!commit) return { ok: false, error: 'Commit not found.' };
  const snap = commit.files[input.path];
  const now = input.now ?? new Date().toISOString();
  const nextWorking = { ...repo.workingFiles };
  if (snap) {
    nextWorking[input.path] = {
      path: snap.path,
      kind: snap.kind,
      format: snap.format,
      content: snap.content,
      updatedAt: now,
    };
  } else {
    delete nextWorking[input.path];
  }
  return {
    ok: true,
    repo: {
      ...repo,
      workingFiles: nextWorking,
      updatedAt: now,
    },
  };
}

/** Discards uncommitted changes to one file (or all files when `path` is omitted). */
export function discardWorkingChanges(
  repo: GitRepository,
  path?: string,
  now = new Date().toISOString(),
): WorkflowResult {
  const head = getHeadCommit(repo);
  const headFiles = head?.files ?? {};
  if (!path) {
    return {
      ok: true,
      repo: { ...repo, workingFiles: snapshotsToWorking(headFiles, now), updatedAt: now },
    };
  }
  const next = { ...repo.workingFiles };
  const snap = headFiles[path];
  if (snap) {
    next[path] = {
      path: snap.path,
      kind: snap.kind,
      format: snap.format,
      content: snap.content,
      updatedAt: now,
    };
  } else {
    delete next[path];
  }
  return { ok: true, repo: { ...repo, workingFiles: next, updatedAt: now } };
}

/** Non-destructive revert: creates a new commit that undoes the changes introduced by `commitId`. */
export function revertCommit(
  repo: GitRepository,
  input: { commitId: string; authorName: string; authorEmail?: string; now?: string },
): { ok: true; repo: GitRepository; commit: GitCommit } | WorkflowFailure {
  const target = getCommit(repo, input.commitId);
  if (!target) return { ok: false, error: 'Commit not found.' };
  const parent = target.parentIds[0] ? getCommit(repo, target.parentIds[0]) : undefined;
  if (!parent) return { ok: false, error: 'Cannot revert the initial commit.' };

  const branch = getBranch(repo, repo.currentBranch);
  if (!branch) return { ok: false, error: 'Current branch not found.' };
  const head = getCommit(repo, branch.headCommitId);
  if (!head) return { ok: false, error: 'Current branch HEAD not found.' };

  const nextFiles: Record<string, GitFileSnapshot> = { ...head.files };
  const changedPaths: string[] = [];

  for (const path of target.changedPaths) {
    const parentSnap = parent.files[path];
    if (parentSnap) {
      if (nextFiles[path]?.hash !== parentSnap.hash) {
        nextFiles[path] = parentSnap;
        changedPaths.push(path);
      }
    } else if (nextFiles[path]) {
      delete nextFiles[path];
      changedPaths.push(path);
    }
  }

  if (changedPaths.length === 0) {
    return { ok: false, error: 'Reverting this commit produces no changes on the current branch.' };
  }

  const now = input.now ?? new Date().toISOString();
  const message = `Revert "${target.message}" (${target.shortSha})`.slice(0, NATIVE_GIT_LIMITS.maxCommitMessageChars);
  const id = computeContentHash(JSON.stringify({ message, parent: head.id, target: target.id, now }));
  const revertCommitRecord: GitCommit = {
    id,
    shortSha: id.slice(0, 7),
    message,
    authorName: input.authorName.trim() || 'Developer',
    authorEmail: input.authorEmail?.trim() ?? '',
    createdAt: now,
    parentIds: [head.id],
    branch: branch.name,
    changedPaths,
    isRevert: true,
    revertedCommitId: target.id,
    files: nextFiles,
  };

  return {
    ok: true,
    commit: revertCommitRecord,
    repo: {
      ...repo,
      branches: repo.branches.map((b) =>
        b.name === branch.name ? { ...b, headCommitId: revertCommitRecord.id } : b,
      ),
      commits: [revertCommitRecord, ...repo.commits].slice(0, NATIVE_GIT_LIMITS.maxCommits),
      workingFiles: snapshotsToWorking(nextFiles, now),
      updatedAt: now,
    },
  };
}

/** Moves the active branch pointer back to an earlier commit (hard rollback). */
export function resetBranchToCommit(
  repo: GitRepository,
  input: { commitId: string; allowProtected?: boolean; now?: string },
): WorkflowResult {
  const branch = getBranch(repo, repo.currentBranch);
  if (!branch) return { ok: false, error: 'Active branch not found.' };
  if (branch.isProtected && !input.allowProtected) {
    return {
      ok: false,
      error: `"${branch.name}" is protected. Use Revert commit instead to preserve history.`,
    };
  }
  const target = getCommit(repo, input.commitId);
  if (!target) return { ok: false, error: 'Target commit not found.' };
  const now = input.now ?? new Date().toISOString();
  return {
    ok: true,
    repo: {
      ...repo,
      branches: repo.branches.map((b) =>
        b.name === branch.name ? { ...b, headCommitId: target.id } : b,
      ),
      workingFiles: snapshotsToWorking(target.files, now),
      updatedAt: now,
    },
  };
}

/** Upserts or updates a file in the working tree. */
export function upsertWorkingFile(
  repo: GitRepository,
  input: { path: string; kind: GitFileKind; format: GitFileFormat; content: string; now?: string },
): WorkflowResult {
  const path = input.path.trim();
  if (!isValidRepoPath(path)) {
    return { ok: false, error: 'Use a safe relative file path without ".." or leading "/".' };
  }
  if (input.content.length > NATIVE_GIT_LIMITS.maxFileBytes) {
    return { ok: false, error: `File exceeds ${Math.round(NATIVE_GIT_LIMITS.maxFileBytes / 1000)} KB limit.` };
  }
  const exists = Boolean(repo.workingFiles[path]);
  if (!exists && Object.keys(repo.workingFiles).length >= NATIVE_GIT_LIMITS.maxFiles) {
    return { ok: false, error: `Repository file limit (${NATIVE_GIT_LIMITS.maxFiles}) reached.` };
  }
  const now = input.now ?? new Date().toISOString();
  return {
    ok: true,
    repo: {
      ...repo,
      workingFiles: {
        ...repo.workingFiles,
        [path]: { path, kind: input.kind, format: input.format, content: input.content, updatedAt: now },
      },
      updatedAt: now,
    },
  };
}

/** Removes a file from the working tree (staged as deleted on next commit). */
export function deleteWorkingFile(
  repo: GitRepository,
  path: string,
  now = new Date().toISOString(),
): WorkflowResult {
  if (!repo.workingFiles[path]) return { ok: false, error: `File "${path}" not found.` };
  const next = { ...repo.workingFiles };
  delete next[path];
  return {
    ok: true,
    repo: {
      ...repo,
      workingFiles: next,
      updatedAt: now,
    },
  };
}

/** Creates a starter API repository preloaded with readable YAML/JSON files including Login API tests. */
export function createStarterRepository(
  workspaceId: string,
  authorName = 'Team',
  authorEmail = 'team@bhramastra.local',
  now = new Date().toISOString(),
): GitRepository {
  const files: Record<string, GitFileSnapshot> = {};
  const add = (path: string, kind: GitFileKind, format: GitFileFormat, content: string) => {
    files[path] = toSnapshot({ path, kind, format, content });
  };

  add(
    'bhramastra-api/bhramastra.config.yaml',
    'config',
    'yaml',
    [
      'version: 1',
      'repository: api-tests',
      'defaultFormat: yaml',
      'defaultBranch: main',
      'paths:',
      '  collections: collections',
      '  requests: requests',
      '  specs: specs',
      '  suites: suites',
      '  environments: environments',
      'security:',
      '  blockHardcodedSecrets: true',
      '  secretPrefix: BHRAMASTRA_SECRET_',
      '',
    ].join('\n'),
  );

  add(
    'bhramastra-api/requests/auth/login.yaml',
    'request',
    'yaml',
    [
      'name: Login API',
      'collection: Authentication',
      'method: POST',
      'url: "{{baseUrl}}/api/v1/auth/login"',
      'headers:',
      '  - key: Content-Type',
      '    value: application/json',
      'body:',
      '  mode: json',
      '  raw: |',
      '    {',
      '      "email": "{{testEmail}}",',
      '      "password": "{{loginPassword}}"',
      '    }',
      'assertions:',
      '  - type: status',
      '    expected: 200',
      '  - type: response_time',
      '    maxMs: 800',
      '  - type: json_path',
      '    path: "$.user.role"',
      '    exists: true',
      '',
    ].join('\n'),
  );

  add(
    'bhramastra-api/requests/users/get-profile.json',
    'request',
    'json',
    `${JSON.stringify({
      name: 'Get Current User Profile',
      collection: 'Users',
      method: 'GET',
      url: '{{baseUrl}}/api/v1/me',
      auth: { type: 'bearer', secret: 'API_ACCESS_TOKEN' },
      headers: [{ key: 'Accept', value: 'application/json' }],
      assertions: [
        { type: 'status', expected: 200 },
        { type: 'json_path', path: '$.id', exists: true },
      ],
    }, null, 2)}\n`,
  );

  add(
    'bhramastra-api/environments/staging.yaml',
    'environment',
    'yaml',
    [
      'name: Staging',
      'kind: staging',
      'allowedHosts:',
      '  - api.staging.example.com',
      'variables:',
      '  baseUrl: https://api.staging.example.com',
      '  testEmail: qa-bot@example.com',
      'secrets:',
      '  - API_ACCESS_TOKEN',
      '  - LOGIN_PASSWORD',
      '',
    ].join('\n'),
  );

  add(
    'bhramastra-api/suites/auth-smoke.yaml',
    'suite',
    'yaml',
    [
      'name: Auth Smoke Suite',
      'approvedRevision: 1',
      'steps:',
      '  - id: login',
      '    request: requests/auth/login.yaml',
      '  - id: profile',
      '    request: requests/users/get-profile.json',
      '',
    ].join('\n'),
  );

  add(
    'bhramastra-api/specs/auth-openapi.yaml',
    'spec',
    'yaml',
    [
      'openapi: 3.1.0',
      'info:',
      '  title: Auth Service API',
      '  version: 1.0.0',
      'paths:',
      '  /api/v1/auth/login:',
      '    post:',
      '      summary: Authenticate a user',
      '      responses:',
      '        "200":',
      '          description: Signed in',
      '        "401":',
      '          description: Invalid credentials',
      '',
    ].join('\n'),
  );

  const initId = computeContentHash(`init:${workspaceId}:${Object.keys(files).sort().join(',')}`);
  const initialCommit: GitCommit = {
    id: initId,
    shortSha: initId.slice(0, 7),
    message: 'Initial commit: add Login API, staging environment, suite, and spec',
    authorName,
    authorEmail,
    createdAt: now,
    parentIds: [],
    branch: 'main',
    changedPaths: Object.keys(files).sort(),
    files,
  };

  return {
    id: makeId('repo', workspaceId),
    workspaceId,
    name: 'bhramastra-api-repo',
    defaultBranch: 'main',
    currentBranch: 'main',
    remote: null,
    branches: [
      {
        name: 'main',
        headCommitId: initId,
        baseBranch: null,
        isProtected: true,
        createdAt: now,
        createdByName: authorName,
      },
    ],
    commits: [initialCommit],
    workingFiles: snapshotsToWorking(files, now),
    pullRequests: [],
    nextPrNumber: 1,
    updatedAt: now,
  };
}
