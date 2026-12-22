// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  buildBranchWebUrl,
  buildCommitWebUrl,
  buildNewPullRequestUrl,
  commitChanges,
  compareBranches,
  computeLineDiff,
  computeWorkingDiff,
  createBranch,
  createGitRemoteClient,
  createPullRequest,
  createStarterRepository,
  deleteBranch,
  getBranchHistory,
  isValidBranchName,
  isValidRepoPath,
  mergePullRequest,
  parseRemoteUrl,
  renameBranch,
  resetBranchToCommit,
  revertCommit,
  reviewPullRequest,
  rollbackFileToCommit,
  scanFileForSecrets,
  switchBranch,
  upsertWorkingFile,
} from '../index.ts';

describe('nativeGit remote URL parsing & validation', () => {
  it('parses GitHub HTTPS and SSH URLs', () => {
    expect(parseRemoteUrl('https://github.com/acme/api-tests.git')).toMatchObject({
      provider: 'github',
      ownerOrOrg: 'acme',
      repository: 'api-tests',
      apiBaseUrl: 'https://api.github.com',
    });
    expect(parseRemoteUrl('git@github.com:acme/api-tests.git')).toMatchObject({
      provider: 'github',
      ownerOrOrg: 'acme',
      repository: 'api-tests',
    });
  });

  it('parses GitLab nested group URLs', () => {
    expect(parseRemoteUrl('https://gitlab.com/acme/qa/platform/api-tests.git')).toMatchObject({
      provider: 'gitlab',
      ownerOrOrg: 'acme',
      project: 'acme/qa/platform',
      repository: 'api-tests',
      apiBaseUrl: 'https://gitlab.com/api/v4',
    });
  });

  it('parses Azure Repos dev.azure.com and visualstudio.com URLs', () => {
    expect(parseRemoteUrl('https://dev.azure.com/acme/QA-Team/_git/api-tests')).toMatchObject({
      provider: 'azure_repos',
      ownerOrOrg: 'acme',
      project: 'QA-Team',
      repository: 'api-tests',
      apiBaseUrl: 'https://dev.azure.com',
    });
    expect(parseRemoteUrl('https://acme.visualstudio.com/QA/_git/api-tests')).toMatchObject({
      provider: 'azure_repos',
      ownerOrOrg: 'acme',
      project: 'QA',
      repository: 'api-tests',
    });
  });

  it('builds provider web URLs for branches, commits, and PRs/MRs', () => {
    const gh = {
      provider: 'github' as const,
      remoteUrl: 'https://github.com/acme/api-tests.git',
      ownerOrOrg: 'acme',
      repository: 'api-tests',
      defaultBranch: 'main',
      basePath: 'bhramastra-api',
      connectedAt: '2026-12-22T00:00:00.000Z',
      lastSyncedAt: null,
    };
    expect(buildBranchWebUrl(gh, 'feature/login')).toBe('https://github.com/acme/api-tests/tree/feature%2Flogin');
    expect(buildCommitWebUrl(gh, 'abc1234')).toBe('https://github.com/acme/api-tests/commit/abc1234');
    expect(buildNewPullRequestUrl(gh, 'feature/login', 'main', 'Login fix')).toContain('/compare/main...feature%2Flogin');

    const gl = { ...gh, provider: 'gitlab' as const, remoteUrl: 'https://gitlab.com/acme/api-tests.git' };
    expect(buildNewPullRequestUrl(gl, 'feature/login', 'main')).toContain('/-/merge_requests/new?');

    const az = {
      ...gh,
      provider: 'azure_repos' as const,
      remoteUrl: 'https://dev.azure.com/acme/QA/_git/api-tests',
      project: 'QA',
    };
    expect(buildNewPullRequestUrl(az, 'feature/login', 'main')).toContain('/pullrequestcreate?');
  });

  it('validates safe repo paths and branch names', () => {
    expect(isValidRepoPath('bhramastra-api/requests/auth/login.yaml')).toBe(true);
    expect(isValidRepoPath('../secret.yaml')).toBe(false);
    expect(isValidRepoPath('/etc/passwd')).toBe(false);
    expect(isValidRepoPath('a\\b.yaml')).toBe(false);

    expect(isValidBranchName('feature/login-api-tests')).toBe(true);
    expect(isValidBranchName('bad branch')).toBe(false);
    expect(isValidBranchName('a..b')).toBe(false);
    expect(isValidBranchName('HEAD')).toBe(false);
  });
});

describe('nativeGit diff & secret scanning', () => {
  it('computes unified LCS line diffs accurately', () => {
    const before = 'name: Login\nexpected: 200\nmaxMs: 800\n';
    const after = 'name: Login\nexpected: 201\nmaxMs: 500\n';
    const diff = computeLineDiff(before, after);
    expect(diff.additions).toBe(2);
    expect(diff.deletions).toBe(2);
    expect(diff.lines.some((l) => l.type === 'added' && l.text.includes('500'))).toBe(true);
    expect(diff.lines.some((l) => l.type === 'removed' && l.text.includes('800'))).toBe(true);
  });

  it('blocks hardcoded secrets in JSON and YAML without echoing secret values', () => {
    const secret = 'sk_live_SUPERSECRET1234567890';
    const yamlFindings = scanFileForSecrets(
      'bhramastra-api/requests/login.yaml',
      `name: Login\nheaders:\n  - key: Authorization\n    value: Bearer ${secret}\n`,
      'yaml',
    );
    expect(yamlFindings.length).toBeGreaterThan(0);
    expect(JSON.stringify(yamlFindings)).not.toContain(secret);

    const jsonFindings = scanFileForSecrets(
      'bhramastra-api/requests/login.json',
      JSON.stringify({ api_token: secret }),
      'json',
    );
    expect(jsonFindings.length).toBeGreaterThan(0);
    expect(JSON.stringify(jsonFindings)).not.toContain(secret);

    const clean = scanFileForSecrets(
      'bhramastra-api/requests/login.json',
      JSON.stringify({ auth: { type: 'bearer', secret: 'API_ACCESS_TOKEN' }, token: '{{accessToken}}' }),
      'json',
    );
    expect(clean).toEqual([]);
  });
});

describe('nativeGit full Ravi workflow (branch -> commit -> diff -> PR -> review -> merge -> pipeline -> rollback)', () => {
  it('supports the full lifecycle and enforces guards', () => {
    let repo = createStarterRepository('ws-1', 'Ravi', 'ravi@example.com', '2026-12-22T09:00:00.000Z');
    const loginPath = 'bhramastra-api/requests/auth/login.yaml';
    const originalLogin = repo.workingFiles[loginPath]!.content;

    // Protected branch guards
    expect(deleteBranch(repo, 'main').ok).toBe(false);
    expect(renameBranch(repo, 'main', 'master').ok).toBe(false);
    expect(resetBranchToCommit(repo, { commitId: repo.commits[0]!.id }).ok).toBe(false);

    // 1. Ravi creates a feature branch
    const branched = createBranch(repo, {
      name: 'feature/login-api-test',
      baseBranch: 'main',
      createdByName: 'Ravi',
      checkout: true,
      now: '2026-12-22T09:05:00.000Z',
    });
    expect(branched.ok).toBe(true);
    if (!branched.ok) return;
    repo = branched.repo;
    expect(repo.currentBranch).toBe('feature/login-api-test');

    // 2. Ravi updates the Login API test
    const updatedLogin = originalLogin.replace('maxMs: 800', 'maxMs: 400');
    const edited = upsertWorkingFile(repo, {
      path: loginPath,
      kind: 'request',
      format: 'yaml',
      content: updatedLogin,
      now: '2026-12-22T09:06:00.000Z',
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    repo = edited.repo;

    // Dirty guard blocks switching branches
    expect(switchBranch(repo, 'main').ok).toBe(false);

    // 3. Working diff shows the change
    const workDiff = computeWorkingDiff(repo);
    expect(workDiff.modified).toBe(1);
    expect(workDiff.files[0]!.path).toBe(loginPath);

    // 4. Commit changes
    const committed = commitChanges(repo, {
      message: 'Tighten Login API latency threshold to 400ms',
      authorName: 'Ravi',
      authorEmail: 'ravi@example.com',
      now: '2026-12-22T09:07:00.000Z',
    });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    repo = committed.repo;
    expect(computeWorkingDiff(repo).files).toHaveLength(0);

    // 5. Branch comparison shows 1 modified file
    const brDiff = compareBranches(repo, 'main', 'feature/login-api-test');
    expect(brDiff.modified).toBe(1);

    // 6. Raise Pull Request
    const prCreated = createPullRequest(repo, {
      title: 'Update Login API latency assertion',
      description: 'Tightens max response time from 800ms to 400ms.',
      sourceBranch: 'feature/login-api-test',
      targetBranch: 'main',
      authorName: 'Ravi',
      now: '2026-12-22T09:08:00.000Z',
    });
    expect(prCreated.ok).toBe(true);
    if (!prCreated.ok) return;
    repo = prCreated.repo;
    expect(prCreated.pullRequest.pipelineRuns).toHaveLength(1);
    expect(prCreated.pullRequest.pipelineRuns[0]!.steps.filter((s) => s.status === 'failed')).toEqual([]);
    expect(prCreated.pullRequest.pipelineRuns[0]!.status).toBe('passed');

    // 7. Request changes blocks merge until approved
    const reqChanges = reviewPullRequest(repo, {
      pullRequestId: prCreated.pullRequest.id,
      reviewerName: 'Team Lead',
      decision: 'request_changes',
      comment: 'Double check staging cold start time.',
      now: '2026-12-22T09:09:00.000Z',
    });
    expect(reqChanges.ok).toBe(true);
    if (!reqChanges.ok) return;
    repo = reqChanges.repo;
    expect(mergePullRequest(repo, { pullRequestId: prCreated.pullRequest.id, mergedByName: 'Team Lead' }).ok).toBe(false);

    // 8. Team Lead approves
    const approved = reviewPullRequest(repo, {
      pullRequestId: prCreated.pullRequest.id,
      reviewerName: 'Team Lead',
      decision: 'approve',
      comment: 'Looks great — merging!',
      now: '2026-12-22T09:10:00.000Z',
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    repo = approved.repo;

    // 9. Merge triggers post-merge CI pipeline execution
    const merged = mergePullRequest(repo, {
      pullRequestId: prCreated.pullRequest.id,
      mergedByName: 'Team Lead',
      now: '2026-12-22T09:11:00.000Z',
    });
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    repo = merged.repo;
    expect(merged.pipelineRun.trigger).toBe('merge');
    expect(merged.pipelineRun.status).toBe('passed');

    // Switch back to main and verify content updated
    const switched = switchBranch(repo, 'main');
    expect(switched.ok).toBe(true);
    if (!switched.ok) return;
    repo = switched.repo;
    expect(repo.workingFiles[loginPath]!.content).toContain('maxMs: 400');

    // 10. Non-destructive rollback via revertCommit restores 800ms
    const reverted = revertCommit(repo, {
      commitId: committed.commit.id,
      authorName: 'Team Lead',
      now: '2026-12-22T09:15:00.000Z',
    });
    expect(reverted.ok).toBe(true);
    if (!reverted.ok) return;
    repo = reverted.repo;
    expect(reverted.commit.isRevert).toBe(true);
    expect(repo.workingFiles[loginPath]!.content).toContain('maxMs: 800');
    expect(getBranchHistory(repo, 'main').length).toBeGreaterThanOrEqual(4);

    // 11. Single-file rollback restores a file to any historical commit
    const fileRollback = rollbackFileToCommit(repo, {
      path: loginPath,
      commitId: committed.commit.id,
    });
    expect(fileRollback.ok).toBe(true);
    if (!fileRollback.ok) return;
    expect(fileRollback.repo.workingFiles[loginPath]!.content).toContain('maxMs: 400');
  });

  it('detects merge conflicts when both branches change the same file', () => {
    let repo = createStarterRepository('ws-conflict', 'Ravi');
    const path = 'bhramastra-api/requests/auth/login.yaml';
    const baseContent = repo.workingFiles[path]!.content;

    const br = createBranch(repo, { name: 'feature/conflict', createdByName: 'Ravi', checkout: true });
    if (!br.ok) throw new Error(br.error);
    repo = br.repo;
    const e1 = upsertWorkingFile(repo, { path, kind: 'request', format: 'yaml', content: baseContent.replace('800', '300') });
    if (!e1.ok) throw new Error(e1.error);
    const c1 = commitChanges(e1.repo, { message: 'Feature 300ms', authorName: 'Ravi' });
    if (!c1.ok) throw new Error(c1.error);
    repo = c1.repo;

    const pr = createPullRequest(repo, {
      title: 'Conflict PR',
      sourceBranch: 'feature/conflict',
      targetBranch: 'main',
      authorName: 'Ravi',
    });
    if (!pr.ok) throw new Error(pr.error);
    repo = pr.repo;

    const sw = switchBranch(repo, 'main');
    if (!sw.ok) throw new Error(sw.error);
    const e2 = upsertWorkingFile(sw.repo, { path, kind: 'request', format: 'yaml', content: baseContent.replace('800', '500') });
    if (!e2.ok) throw new Error(e2.error);
    const c2 = commitChanges(e2.repo, { message: 'Main 500ms', authorName: 'Lead' });
    if (!c2.ok) throw new Error(c2.error);
    repo = c2.repo;

    const mergeAttempt = mergePullRequest(repo, { pullRequestId: pr.pullRequest.id, mergedByName: 'Lead' });
    expect(mergeAttempt.ok).toBe(false);
    if (!mergeAttempt.ok) {
      expect(mergeAttempt.conflicts).toContain(path);
    }
  });
});

describe('createGitRemoteClient (GitHub, GitLab, Azure Repos)', () => {
  it('calls GitHub, GitLab, and Azure Repos REST APIs cleanly without leaking tokens', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('api.github.com/repos/')) {
        if (init?.method === 'POST') {
          return new Response(JSON.stringify({ number: 42, html_url: 'https://github.com/acme/api-tests/pull/42', title: 'Test PR' }), { status: 201 });
        }
        return new Response(JSON.stringify({ default_branch: 'main', full_name: 'acme/api-tests' }), { status: 200 });
      }
      if (url.includes('gitlab.com/api/v4/projects/')) {
        return new Response(JSON.stringify({ default_branch: 'main', path_with_namespace: 'acme/api-tests' }), { status: 200 });
      }
      if (url.includes('dev.azure.com/acme/QA/')) {
        return new Response(JSON.stringify({ value: [{ name: 'refs/heads/main', objectId: '1234567abcdef' }] }), { status: 200 });
      }
      return new Response('nope', { status: 401 });
    });

    const client = createGitRemoteClient({ fetchImpl: fetchMock as unknown as typeof fetch });

    const gh = {
      provider: 'github' as const,
      remoteUrl: 'https://github.com/acme/api-tests.git',
      ownerOrOrg: 'acme',
      repository: 'api-tests',
      defaultBranch: 'main',
      basePath: 'bhramastra-api',
      connectedAt: '2026-12-22T00:00:00.000Z',
      lastSyncedAt: null,
    };
    const ghTest = await client.testConnection(gh, 'ghp_secret');
    expect(ghTest).toEqual({ ok: true, data: { defaultBranch: 'main', fullName: 'acme/api-tests' } });

    const ghPr = await client.openPullRequest(gh, 'ghp_secret', {
      title: 'Test PR',
      description: 'Desc',
      sourceBranch: 'feature/login',
      targetBranch: 'main',
    });
    expect(ghPr).toEqual({ ok: true, data: { number: 42, url: 'https://github.com/acme/api-tests/pull/42', title: 'Test PR' } });

    const gl = { ...gh, provider: 'gitlab' as const, remoteUrl: 'https://gitlab.com/acme/api-tests.git' };
    expect(await client.testConnection(gl, 'glpat_secret')).toEqual({
      ok: true,
      data: { defaultBranch: 'main', fullName: 'acme/api-tests' },
    });

    const az = {
      ...gh,
      provider: 'azure_repos' as const,
      remoteUrl: 'https://dev.azure.com/acme/QA/_git/api-tests',
      project: 'QA',
    };
    const azBranches = await client.listBranches(az, 'az_secret');
    expect(azBranches).toEqual({
      ok: true,
      data: [{ name: 'main', sha: '1234567abcdef' }],
    });

    const unauthorized = await client.testConnection(
      { ...gh, ownerOrOrg: 'missing', apiBaseUrl: 'https://unknown.example.com' },
      'SUPER_SECRET_DO_NOT_LEAK',
    );
    expect(unauthorized.ok).toBe(false);
    if (!unauthorized.ok) {
      expect(unauthorized.error).not.toContain('SUPER_SECRET_DO_NOT_LEAK');
    }
  });
});
