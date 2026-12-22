import { Badge, Button, Card, EmptyState, Field, Note, ThemedSelect } from '@bhramastra/ui';
import type { GitPullRequest, GitRepository, GitReviewDecision } from '@bhramastra/api-contracts';
import {
  buildNewPullRequestUrl,
  closePullRequest,
  compareBranches,
  createGitRemoteClient,
  createPullRequest,
  mergePullRequest,
  prTerminology,
  rerunPullRequestPipeline,
  reviewPullRequest,
} from '@bhramastra/api-core';
import {
  CheckCircle2,
  ExternalLink,
  GitMerge,
  GitPullRequest as GitPullRequestIcon,
  MessageSquare,
  Play,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getSessionGitToken } from '../../domain/nativeGit';
import { useFeedback } from '../../shared/feedback';
import { H2, H3 } from '../../shared/layout';
import { DiffView } from './DiffView';
import { pipelineStatusBadge, prStatusBadge, reviewDecisionLabel, shortDate } from './gitBadges';

export function GitPullRequestsTab({
  workspaceId,
  repo,
  authorName,
  authorEmail,
  prefill,
  onClearPrefill,
  onRepoChange,
}: {
  workspaceId: string;
  repo: GitRepository;
  authorName: string;
  authorEmail: string;
  prefill: { sourceBranch: string; targetBranch: string } | null;
  onClearPrefill: () => void;
  onRepoChange: (next: GitRepository, notice?: string) => Promise<void>;
}) {
  const { toast, confirm } = useFeedback();
  const term = prTerminology(repo.remote?.provider);
  const [creating, setCreating] = useState(Boolean(prefill));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [sourceBranch, setSourceBranch] = useState(
    prefill?.sourceBranch ?? repo.branches.find((b) => b.name !== repo.defaultBranch)?.name ?? repo.currentBranch,
  );
  const [targetBranch, setTargetBranch] = useState(prefill?.targetBranch ?? repo.defaultBranch);
  const [selectedPrId, setSelectedPrId] = useState<string | null>(repo.pullRequests[0]?.id ?? null);
  const [reviewComment, setReviewComment] = useState('');
  const [showDiff, setShowDiff] = useState(true);
  const [openingRemote, setOpeningRemote] = useState(false);

  useEffect(() => {
    if (prefill) {
      setCreating(true);
      setSourceBranch(prefill.sourceBranch);
      setTargetBranch(prefill.targetBranch);
      onClearPrefill();
    }
  }, [prefill, onClearPrefill]);

  const activePr: GitPullRequest | undefined =
    repo.pullRequests.find((p) => p.id === selectedPrId) ?? repo.pullRequests[0];

  const prDiff = useMemo(() => {
    if (!activePr) return null;
    if (activePr.mergeCommitId) {
      const mergeCommit = repo.commits.find((c) => c.id === activePr.mergeCommitId);
      if (mergeCommit) {
        return compareBranches(repo, activePr.targetBranch, activePr.sourceBranch);
      }
    }
    return compareBranches(repo, activePr.targetBranch, activePr.sourceBranch);
  }, [repo, activePr]);

  const handleCreate = async () => {
    const remoteUrl = repo.remote
      ? buildNewPullRequestUrl(repo.remote, sourceBranch, targetBranch, title)
      : null;
    const res = createPullRequest(repo, {
      title,
      description,
      sourceBranch,
      targetBranch,
      authorName,
      remoteUrl,
    });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setCreating(false);
    setTitle('');
    setDescription('');
    setSelectedPrId(res.pullRequest.id);
    await onRepoChange(res.repo, `Opened ${term} #${res.pullRequest.number}: ${res.pullRequest.title}`);
  };

  const handleReview = async (decision: GitReviewDecision) => {
    if (!activePr) return;
    const res = reviewPullRequest(repo, {
      pullRequestId: activePr.id,
      reviewerName: authorName,
      decision,
      comment: reviewComment,
    });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setReviewComment('');
    const label = decision === 'approve' ? 'Approved' : decision === 'request_changes' ? 'Requested changes on' : 'Commented on';
    await onRepoChange(res.repo, `${label} ${term} #${activePr.number}`);
  };

  const handleMerge = async () => {
    if (!activePr) return;
    const ok = await confirm({
      title: `Merge ${term} #${activePr.number} into ${activePr.targetBranch}?`,
      text: 'Changes will be merged and the CI pipeline (secret scan, syntax, request contracts, suite check) will execute automatically.',
      confirm: 'Merge & run pipeline',
    });
    if (!ok) return;
    const res = mergePullRequest(repo, {
      pullRequestId: activePr.id,
      mergedByName: authorName,
      mergedByEmail: authorEmail,
    });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    await onRepoChange(
      res.repo,
      `Merged #${activePr.number} (${res.mergeCommit.shortSha}) — Pipeline ${res.pipelineRun.status.toUpperCase()}`,
    );
  };

  const handleClose = async () => {
    if (!activePr) return;
    const res = closePullRequest(repo, activePr.id);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    await onRepoChange(res.repo, `Closed ${term} #${activePr.number}`);
  };

  const handleRerunPipeline = async () => {
    if (!activePr) return;
    const res = rerunPullRequestPipeline(repo, activePr.id);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    await onRepoChange(res.repo, `Re-ran CI pipeline for ${term} #${activePr.number}`);
  };

  const handleRaiseRemotePr = async () => {
    if (!activePr || !repo.remote) return;
    const token = getSessionGitToken(workspaceId);
    if (!token) {
      toast('Enter a session access token in the Remotes tab first to open a PR directly via the provider API.', 'error');
      return;
    }
    setOpeningRemote(true);
    try {
      const client = createGitRemoteClient();
      const result = await client.openPullRequest(repo.remote, token, {
        title: activePr.title,
        description: activePr.description,
        sourceBranch: activePr.sourceBranch,
        targetBranch: activePr.targetBranch,
      });
      if (!result.ok) {
        toast(result.error, 'error');
        return;
      }
      const nextRepo: GitRepository = {
        ...repo,
        pullRequests: repo.pullRequests.map((p) =>
          p.id === activePr.id ? { ...p, remoteUrl: result.data.url } : p,
        ),
      };
      await onRepoChange(nextRepo, `Created remote ${term} #${result.data.number}`);
    } finally {
      setOpeningRemote(false);
    }
  };

  const branchOptions = repo.branches.map((b) => ({ value: b.name, label: b.name }));

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className={H2}>{term}s & CI pipeline</h2>
            <p className="m-0 text-[12.5px] text-muted">
              Update API tests on a branch → raise {term} → team review → merge → automatic CI pipeline execution.
            </p>
          </div>
          <Button variant="primary" onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
            <GitPullRequestIcon size={14} aria-hidden="true" />
            {creating ? 'Cancel' : `New ${term}`}
          </Button>
        </div>

        {creating && (
          <div className="flex flex-col gap-3 border-t border-line pt-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <ThemedSelect
                id="git-pr-source-branch"
                ariaLabel="Source branch"
                compact
                value={sourceBranch}
                onChange={setSourceBranch}
                options={branchOptions}
              />
              <span className="text-[12.5px] text-muted">into</span>
              <ThemedSelect
                id="git-pr-target-branch"
                ariaLabel="Target branch"
                compact
                value={targetBranch}
                onChange={setTargetBranch}
                options={branchOptions}
              />
            </div>
            <Field label={`${term} title`} id="git-pr-title">
              <input
                id="git-pr-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Update Login API assertions for role validation"
                className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none focus:border-accent"
              />
            </Field>
            <Field label="Description (optional)" id="git-pr-desc">
              <textarea
                id="git-pr-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Summarize what changed in the API request, spec, or assertions."
                className="w-full resize-y rounded-lg border border-line bg-bg p-3 text-[13px] text-text outline-none focus:border-accent"
              />
            </Field>
            <div className="flex justify-end">
              <Button variant="primary" disabled={!title.trim()} onClick={() => void handleCreate()}>
                Raise {term}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {repo.pullRequests.length === 0 ? (
        <EmptyState
          testId="native-git-prs-empty"
          icon={GitPullRequestIcon}
          title={`No ${term.toLowerCase()}s yet`}
          hint={`Create a feature branch, commit API test changes, and raise a ${term.toLowerCase()} for review.`}
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[320px_1fr]">
          <Card className="flex flex-col gap-1 p-3">
            <h3 className={`${H3} mb-1 px-1`}>All {term.toLowerCase()}s ({repo.pullRequests.length})</h3>
            {repo.pullRequests.map((pr) => {
              const badge = prStatusBadge(pr.status);
              const selected = activePr?.id === pr.id;
              return (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => setSelectedPrId(pr.id)}
                  className={`flex w-full cursor-pointer flex-col items-start gap-1 rounded-lg border p-3 text-left ${
                    selected
                      ? 'border-accent/60 bg-accent/10 text-text'
                      : 'border-transparent bg-transparent text-text hover:bg-bg/70'
                  }`}
                >
                  <span className="text-[13px] font-semibold">#{pr.number} {pr.title}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                    <code className="font-[family-name:var(--font-mono)] text-[11px] text-muted">
                      {pr.sourceBranch} → {pr.targetBranch}
                    </code>
                  </div>
                  <span className="text-[11.5px] text-muted">
                    {pr.authorName} · {shortDate(pr.createdAt)}
                  </span>
                </button>
              );
            })}
          </Card>

          {activePr && (
            <div className="flex min-w-0 flex-col gap-4">
              <Card className="flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="m-0 text-[16px] font-bold text-text">
                        #{activePr.number} {activePr.title}
                      </h3>
                      <Badge tone={prStatusBadge(activePr.status).tone}>
                        {prStatusBadge(activePr.status).label}
                      </Badge>
                    </div>
                    <p className="m-0 mt-1 text-[12.5px] text-muted">
                      <code>{activePr.sourceBranch}</code> → <code>{activePr.targetBranch}</code> · opened by{' '}
                      {activePr.authorName} on {shortDate(activePr.createdAt)}
                    </p>
                    {activePr.description && (
                      <p className="m-0 mt-2 text-[13px] text-text">{activePr.description}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {repo.remote && (
                      <Button variant="ghost" disabled={openingRemote} onClick={() => void handleRaiseRemotePr()}>
                        {openingRemote ? 'Opening…' : `Sync to ${repo.remote.provider === 'gitlab' ? 'GitLab' : repo.remote.provider === 'azure_repos' ? 'Azure Repos' : 'GitHub'}`}
                      </Button>
                    )}
                    {activePr.remoteUrl && (
                      <a
                        href={activePr.remoteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 text-[12.5px] font-medium text-accent-text hover:underline"
                      >
                        Open remote <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    )}
                    {activePr.status !== 'merged' && activePr.status !== 'closed' && (
                      <>
                        <Button variant="ghost" onClick={() => void handleClose()}>Close</Button>
                        <Button onClick={() => void handleMerge()}>
                          <GitMerge size={14} aria-hidden="true" />
                          Merge {term}
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {activePr.status === 'changes_requested' && (
                  <Note tone="error">
                    Changes were requested. Address the feedback and approve before merging.
                  </Note>
                )}

                {activePr.mergedAt && (
                  <Note tone="success">
                    Merged on {shortDate(activePr.mergedAt)}
                    {activePr.mergeCommitId ? <> (commit <code>{activePr.mergeCommitId.slice(0, 7)}</code>)</> : null}.
                  </Note>
                )}
              </Card>

              {/* CI Pipeline Runs */}
              <Card className="flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={H3}>CI Pipeline ({activePr.pipelineRuns.length})</h3>
                  <Button variant="ghost" onClick={() => void handleRerunPipeline()}>
                    <Play size={14} aria-hidden="true" />
                    Run pipeline
                  </Button>
                </div>
                {activePr.pipelineRuns.length === 0 ? (
                  <p className="m-0 text-[12.5px] text-muted">No pipeline executions yet.</p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {activePr.pipelineRuns.slice(0, 3).map((run) => (
                      <div key={run.id} className="rounded-lg border border-line bg-bg/50 p-3">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={run.status === 'passed' ? 'success' : 'danger'}>
                              {run.status === 'passed' ? 'Pipeline passed' : 'Pipeline failed'}
                            </Badge>
                            <Badge tone="neutral">{run.trigger === 'merge' ? 'Post-merge' : run.trigger === 'pull_request' ? 'PR check' : 'Manual'}</Badge>
                            <code className="text-[11.5px] text-muted">{run.commitId.slice(0, 7)}</code>
                          </div>
                          <span className="text-[11.5px] text-muted">
                            {run.durationMs} ms · {shortDate(run.startedAt)}
                          </span>
                        </div>
                        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[12.5px]">
                          {run.steps.map((step) => {
                            const badge = pipelineStatusBadge(step.status);
                            return (
                              <li key={step.name} className="flex flex-wrap items-center justify-between gap-2 border-t border-line/50 pt-1.5">
                                <span className="font-medium text-text">{step.name}</span>
                                <span className="flex items-center gap-2 text-muted">
                                  <span>{step.summary}</span>
                                  <Badge tone={badge.tone}>{badge.label}</Badge>
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Team Lead Review */}
              <Card className="flex flex-col gap-3 p-4">
                <h3 className={H3}>Reviews ({activePr.reviews.length})</h3>
                {activePr.reviews.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {activePr.reviews.map((rev) => {
                      const info = reviewDecisionLabel(rev.decision);
                      return (
                        <div key={rev.id} className="rounded-lg border border-line bg-bg/40 p-2.5 text-[12.5px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-text">{rev.reviewerName}</strong>
                            <Badge tone={info.tone}>{info.label}</Badge>
                            <span className="text-[11.5px] text-muted">{shortDate(rev.createdAt)}</span>
                          </div>
                          {rev.comment && <p className="m-0 mt-1 text-text">{rev.comment}</p>}
                        </div>
                      );
                    })}
                  </div>
                )}

                {activePr.status !== 'merged' && activePr.status !== 'closed' && (
                  <div className="flex flex-col gap-2 border-t border-line pt-3">
                    <textarea
                      aria-label="Review comment"
                      rows={2}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="Leave review notes for the team…"
                      className="w-full resize-y rounded-lg border border-line bg-bg p-2.5 text-[13px] text-text outline-none focus:border-accent"
                    />
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="ghost" onClick={() => void handleReview('comment')}>
                        <MessageSquare size={14} aria-hidden="true" />
                        Comment
                      </Button>
                      <Button variant="ghost" onClick={() => void handleReview('request_changes')}>
                        <XCircle size={14} aria-hidden="true" />
                        Request changes
                      </Button>
                      <Button onClick={() => void handleReview('approve')}>
                        <CheckCircle2 size={14} aria-hidden="true" />
                        Approve
                      </Button>
                    </div>
                  </div>
                )}
              </Card>

              {/* Diff Toggle */}
              <div className="flex flex-col gap-2">
                <Button
                  variant="ghost"
                  className="self-start"
                  aria-expanded={showDiff}
                  onClick={() => setShowDiff((v) => !v)}
                >
                  {showDiff ? 'Hide diff' : 'Show diff'}
                </Button>
                {showDiff && prDiff && (
                  <DiffView
                    diff={prDiff}
                    emptyTitle="Diff matches target branch"
                    emptyDetail={
                      activePr.status === 'merged'
                        ? 'This pull request has already been merged into the target branch.'
                        : 'No line-level differences remain between source and target.'
                    }
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
