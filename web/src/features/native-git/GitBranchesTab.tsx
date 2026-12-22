import { Badge, Button, Card, Field, Note, ThemedSelect } from '@bhramastra/ui';
import type { GitRepository } from '@bhramastra/api-contracts';
import {
  buildBranchWebUrl,
  compareBranches,
  createBranch,
  deleteBranch,
  getCommit,
  renameBranch,
  switchBranch,
  toBranchSlug,
} from '@bhramastra/api-core';
import { ExternalLink, GitBranch, GitPullRequest, Shield, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useFeedback } from '../../shared/feedback';
import { H2, LineItem } from '../../shared/layout';
import { shortDate } from './gitBadges';

export function GitBranchesTab({
  repo,
  dirtyCount,
  authorName,
  onRepoChange,
  onStartPr,
}: {
  repo: GitRepository;
  dirtyCount: number;
  authorName: string;
  onRepoChange: (next: GitRepository, notice?: string) => Promise<void>;
  onStartPr: (sourceBranch: string, targetBranch: string) => void;
}) {
  const { toast, confirm } = useFeedback();
  const [newName, setNewName] = useState('');
  const [baseBranch, setBaseBranch] = useState(repo.currentBranch);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const handleCreate = async () => {
    const cleaned = newName.trim();
    if (!cleaned) {
      toast('Enter a branch name.', 'error');
      return;
    }
    const res = createBranch(repo, {
      name: cleaned,
      baseBranch,
      createdByName: authorName,
      checkout: true,
    });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setNewName('');
    await onRepoChange(res.repo, `Created and switched to branch "${cleaned}"`);
  };

  const handleSwitch = async (name: string) => {
    let res = switchBranch(repo, name);
    if (!res.ok && dirtyCount > 0) {
      const ok = await confirm({
        title: `Discard changes and switch to "${name}"?`,
        text: `You have ${dirtyCount} uncommitted file${dirtyCount === 1 ? '' : 's'} on "${repo.currentBranch}".`,
        confirm: 'Discard & switch',
        kind: 'danger',
      });
      if (!ok) return;
      res = switchBranch(repo, name, { discardChanges: true });
    }
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    await onRepoChange(res.repo, `Switched to branch "${name}"`);
  };

  const handleDelete = async (name: string) => {
    const ok = await confirm({
      title: `Delete branch "${name}"?`,
      text: 'The branch pointer will be removed. Commits already merged remain in history.',
      confirm: 'Delete branch',
      kind: 'danger',
    });
    if (!ok) return;
    const res = deleteBranch(repo, name);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    await onRepoChange(res.repo, `Deleted branch "${name}"`);
  };

  const handleRenameSubmit = async (oldName: string) => {
    const res = renameBranch(repo, oldName, renameValue);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setRenaming(null);
    setRenameValue('');
    await onRepoChange(res.repo, `Renamed "${oldName}" to "${renameValue.trim()}"`);
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-col gap-0.5">
          <h2 className={H2}>Create a branch</h2>
          <p className="m-0 text-[12.5px] text-muted">
            Isolate API test updates (for example <code>feature/login-api-tests</code>) before opening a pull request.
          </p>
        </div>

        {dirtyCount > 0 && (
          <Note>
            You have {dirtyCount} uncommitted file{dirtyCount === 1 ? '' : 's'} on <strong>{repo.currentBranch}</strong>.
            Branching from {repo.currentBranch} keeps your edits ready to commit.
          </Note>
        )}

        <div className="flex flex-wrap items-end gap-2.5">
          <div className="min-w-[220px] flex-1">
            <Field label="New branch name" id="git-new-branch-name">
              <input
                id="git-new-branch-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="feature/login-api-update"
                className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-[family-name:var(--font-mono)] text-[13px] text-text outline-none focus:border-accent"
              />
            </Field>
          </div>
          <div className="min-w-[180px]">
            <ThemedSelect
              id="git-base-branch"
              ariaLabel="Base branch"
              value={baseBranch}
              onChange={setBaseBranch}
              options={repo.branches.map((b) => ({ value: b.name, label: `from ${b.name}` }))}
            />
          </div>
          <Button
            variant="ghost"
            onClick={() => setNewName(`feature/${toBranchSlug(newName || 'update-login-api')}`)}
          >
            Suggest name
          </Button>
          <Button variant="primary" disabled={!newName.trim()} onClick={() => void handleCreate()}>
            <GitBranch size={14} aria-hidden="true" />
            Create branch
          </Button>
        </div>
      </Card>

      <Card className="p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className={H2}>Branches ({repo.branches.length})</h2>
          <span className="text-[12.5px] text-muted">Active: <strong className="text-text">{repo.currentBranch}</strong></span>
        </div>

        <div className="flex flex-col">
          {repo.branches.map((branch) => {
            const isCurrent = branch.name === repo.currentBranch;
            const head = getCommit(repo, branch.headCommitId);
            const target = branch.baseBranch ?? repo.defaultBranch;
            const aheadDiff = branch.name !== target ? compareBranches(repo, target, branch.name) : null;
            const remoteLink = repo.remote ? buildBranchWebUrl(repo.remote, branch.name) : null;

            return (
              <LineItem
                key={branch.name}
                title={(
                  <span className="flex flex-wrap items-center gap-2">
                    <code className="font-[family-name:var(--font-mono)] text-[13px] text-text">
                      {branch.name}
                    </code>
                    {isCurrent && <Badge tone="accent">Active</Badge>}
                    {branch.isProtected && (
                      <Badge tone="success">
                        <Shield size={11} aria-hidden="true" /> Protected
                      </Badge>
                    )}
                    {aheadDiff && aheadDiff.files.length > 0 && (
                      <Badge tone="warning">
                        {aheadDiff.files.length} changed vs {target}
                      </Badge>
                    )}
                  </span>
                )}
                detail={(
                  <>
                    HEAD <code>{head?.shortSha ?? branch.headCommitId.slice(0, 7)}</code>
                    {head ? ` — ${head.message}` : ''} · created by {branch.createdByName} on {shortDate(branch.createdAt)}
                  </>
                )}
              >
                {renaming === branch.name ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      aria-label={`Rename ${branch.name}`}
                      type="text"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      className="rounded-md border border-line bg-bg px-2.5 py-1.5 font-[family-name:var(--font-mono)] text-[12.5px] text-text outline-none focus:border-accent"
                    />
                    <Button onClick={() => void handleRenameSubmit(branch.name)}>Save</Button>
                    <Button variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {!isCurrent && (
                      <Button variant="ghost" onClick={() => void handleSwitch(branch.name)}>
                        Switch
                      </Button>
                    )}
                    {aheadDiff && aheadDiff.files.length > 0 && (
                      <Button variant="ghost" onClick={() => onStartPr(branch.name, target)}>
                        <GitPullRequest size={14} aria-hidden="true" />
                        Raise PR
                      </Button>
                    )}
                    {!branch.isProtected && (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setRenaming(branch.name);
                          setRenameValue(branch.name);
                        }}
                      >
                        Rename
                      </Button>
                    )}
                    {remoteLink && (
                      <a
                        href={remoteLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 text-[12.5px] font-medium text-accent-text hover:underline"
                      >
                        Remote <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    )}
                    {!branch.isProtected && !isCurrent && (
                      <Button
                        variant="danger"
                        aria-label={`Delete branch ${branch.name}`}
                        onClick={() => void handleDelete(branch.name)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                )}
              </LineItem>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
