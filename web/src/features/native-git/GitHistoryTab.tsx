import { Badge, Button, Card, EmptyState, ThemedSelect } from '@bhramastra/ui';
import type { GitRepository } from '@bhramastra/api-contracts';
import {
  buildCommitWebUrl,
  compareCommits,
  getBranchHistory,
  resetBranchToCommit,
  revertCommit,
  rollbackFileToCommit,
} from '@bhramastra/api-core';
import { ExternalLink, History, RotateCcw, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useFeedback } from '../../shared/feedback';
import { H2, H3 } from '../../shared/layout';
import { DiffView } from './DiffView';
import { shortDate } from './gitBadges';

export function GitHistoryTab({
  repo,
  authorName,
  authorEmail,
  onRepoChange,
}: {
  repo: GitRepository;
  authorName: string;
  authorEmail: string;
  onRepoChange: (next: GitRepository, notice?: string) => Promise<void>;
}) {
  const { toast, confirm } = useFeedback();
  const [branchFilter, setBranchFilter] = useState<string>('__all__');
  const [selectedId, setSelectedId] = useState<string | null>(repo.commits[0]?.id ?? null);

  const commits = useMemo(
    () => getBranchHistory(repo, branchFilter === '__all__' ? undefined : branchFilter),
    [repo, branchFilter],
  );

  const activeCommit = commits.find((c) => c.id === selectedId) ?? commits[0] ?? null;
  const commitDiff = useMemo(
    () => (activeCommit ? compareCommits(repo, activeCommit.id) : null),
    [repo, activeCommit],
  );

  const activeBranch = repo.branches.find((b) => b.name === repo.currentBranch);

  const handleRevertCommit = async (commitId: string, shortSha: string) => {
    const ok = await confirm({
      title: `Revert commit ${shortSha}?`,
      text: `A new revert commit will be created on "${repo.currentBranch}" undoing the changes from ${shortSha}. History is preserved.`,
      confirm: 'Create revert commit',
    });
    if (!ok) return;
    const res = revertCommit(repo, { commitId, authorName, authorEmail });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setSelectedId(res.commit.id);
    await onRepoChange(res.repo, `Reverted ${shortSha} as new commit ${res.commit.shortSha}`);
  };

  const handleResetBranch = async (commitId: string, shortSha: string) => {
    const ok = await confirm({
      title: `Reset "${repo.currentBranch}" to ${shortSha}?`,
      text: 'This moves the branch head back and replaces working tree files with that snapshot.',
      confirm: 'Reset branch',
      kind: 'danger',
    });
    if (!ok) return;
    const res = resetBranchToCommit(repo, { commitId });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    await onRepoChange(res.repo, `Reset "${repo.currentBranch}" to ${shortSha}`);
  };

  const handleRestoreFile = async (commitId: string, shortSha: string, path: string) => {
    const res = rollbackFileToCommit(repo, { path, commitId });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    await onRepoChange(res.repo, `Restored ${path} from ${shortSha} into working tree`);
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-col gap-0.5">
          <h2 className={H2}>Commit history & rollback</h2>
          <p className="m-0 text-[12.5px] text-muted">
            Inspect every change, restore a single file, or safely revert a commit without losing audit history.
          </p>
        </div>
        <ThemedSelect
          id="git-history-branch-filter"
          ariaLabel="Filter commits by branch"
          compact
          value={branchFilter}
          onChange={setBranchFilter}
          options={[
            { value: '__all__', label: 'All branches' },
            ...repo.branches.map((b) => ({ value: b.name, label: `Branch: ${b.name}` })),
          ]}
        />
      </Card>

      {commits.length === 0 ? (
        <EmptyState
          testId="native-git-history-empty"
          icon={History}
          title="No commits yet"
          hint="Make a change under Files & Changes and create your first commit."
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[360px_1fr]">
          <Card className="flex flex-col gap-1 p-3">
            <h3 className={`${H3} mb-1 px-1`}>Commits ({commits.length})</h3>
            {commits.map((commit) => {
              const selected = activeCommit?.id === commit.id;
              const isHead = repo.branches.some((b) => b.headCommitId === commit.id);
              return (
                <button
                  key={commit.id}
                  type="button"
                  onClick={() => setSelectedId(commit.id)}
                  className={`flex w-full cursor-pointer flex-col items-start gap-1 rounded-lg border p-3 text-left ${
                    selected
                      ? 'border-accent/60 bg-accent/10 text-text'
                      : 'border-transparent bg-transparent text-text hover:bg-bg/70'
                  }`}
                >
                  <span className="line-clamp-2 text-[13px] font-semibold">{commit.message}</span>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                    <code className="font-[family-name:var(--font-mono)] text-accent-text">
                      {commit.shortSha}
                    </code>
                    <Badge tone="neutral">{commit.branch}</Badge>
                    {isHead && <Badge tone="success">HEAD</Badge>}
                    {commit.isRevert && <Badge tone="warning">Revert</Badge>}
                    {commit.parentIds.length > 1 && <Badge tone="accent">Merge</Badge>}
                  </div>
                  <span className="text-[11.5px] text-muted">
                    {commit.authorName} · {shortDate(commit.createdAt)} · {commit.changedPaths.length} file{commit.changedPaths.length === 1 ? '' : 's'}
                  </span>
                </button>
              );
            })}
          </Card>

          {activeCommit && (
            <div className="flex min-w-0 flex-col gap-4">
              <Card className="flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="m-0 text-[15px] font-bold text-text">{activeCommit.message}</h3>
                    <p className="m-0 mt-1 text-[12.5px] text-muted">
                      <code>{activeCommit.shortSha}</code> · {activeCommit.authorName}
                      {activeCommit.authorEmail ? ` (${activeCommit.authorEmail})` : ''} · {shortDate(activeCommit.createdAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {repo.remote && (
                      <a
                        href={buildCommitWebUrl(repo.remote, activeCommit.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 text-[12.5px] font-medium text-accent-text hover:underline"
                      >
                        View on remote <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    )}
                    {activeCommit.parentIds.length > 0 && (
                      <Button
                        variant="ghost"
                        onClick={() => void handleRevertCommit(activeCommit.id, activeCommit.shortSha)}
                      >
                        <Undo2 size={14} aria-hidden="true" />
                        Revert commit
                      </Button>
                    )}
                    {activeBranch && !activeBranch.isProtected && activeBranch.headCommitId !== activeCommit.id && (
                      <Button
                        variant="danger"
                        onClick={() => void handleResetBranch(activeCommit.id, activeCommit.shortSha)}
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                        Reset {repo.currentBranch} here
                      </Button>
                    )}
                  </div>
                </div>
              </Card>

              {commitDiff && (
                <DiffView
                  diff={commitDiff}
                  emptyTitle="No file diff"
                  emptyDetail="This commit did not alter file contents."
                  onRestoreFile={(path) => void handleRestoreFile(activeCommit.id, activeCommit.shortSha, path)}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
