import { Card, ThemedSelect } from '@bhramastra/ui';
import type { GitRepository } from '@bhramastra/api-contracts';
import { compareBranches, compareCommits, computeWorkingDiff } from '@bhramastra/api-core';
import { useMemo, useState } from 'react';
import { H2 } from '../../shared/layout';
import { DiffView } from './DiffView';

type CompareMode = 'working' | 'branches' | 'commits';

export function GitCompareTab({ repo }: { repo: GitRepository }) {
  const [mode, setMode] = useState<CompareMode>('working');
  const [baseBranch, setBaseBranch] = useState(repo.defaultBranch);
  const [headBranch, setHeadBranch] = useState(
    repo.branches.find((b) => b.name !== repo.defaultBranch)?.name ?? repo.currentBranch,
  );
  const [fromCommit, setFromCommit] = useState(repo.commits[1]?.id ?? repo.commits[0]?.id ?? '');
  const [toCommit, setToCommit] = useState(repo.commits[0]?.id ?? '');

  const diff = useMemo(() => {
    if (mode === 'working') return computeWorkingDiff(repo);
    if (mode === 'branches') return compareBranches(repo, baseBranch, headBranch);
    return compareCommits(repo, toCommit, fromCommit);
  }, [mode, repo, baseBranch, headBranch, fromCommit, toCommit]);

  const branchOptions = repo.branches.map((b) => ({
    value: b.name,
    label: b.isProtected ? `${b.name} (protected)` : b.name,
  }));
  const commitOptions = repo.commits.map((c) => ({
    value: c.id,
    label: `${c.shortSha} — ${c.message.slice(0, 48)}`,
  }));

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-end justify-between gap-3 p-4">
        <div className="flex flex-col gap-1">
          <h2 className={H2}>Change comparison</h2>
          <p className="m-0 text-[12.5px] text-muted">
            Review line-by-line JSON/YAML differences before raising a pull request or merging.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2.5">
          <ThemedSelect
            id="git-compare-mode"
            ariaLabel="Comparison mode"
            compact
            value={mode}
            onChange={(v) => setMode(v as CompareMode)}
            options={[
              { value: 'working', label: 'Working tree vs HEAD' },
              { value: 'branches', label: 'Branch vs branch' },
              { value: 'commits', label: 'Commit vs commit' },
            ]}
          />
          {mode === 'branches' && (
            <>
              <ThemedSelect
                id="git-compare-base"
                ariaLabel="Base branch"
                compact
                value={baseBranch}
                onChange={setBaseBranch}
                options={branchOptions}
              />
              <span className="pb-2 text-[12.5px] text-muted">→</span>
              <ThemedSelect
                id="git-compare-head"
                ariaLabel="Head branch"
                compact
                value={headBranch}
                onChange={setHeadBranch}
                options={branchOptions}
              />
            </>
          )}
          {mode === 'commits' && (
            <>
              <ThemedSelect
                id="git-compare-from"
                ariaLabel="From commit"
                compact
                value={fromCommit}
                onChange={setFromCommit}
                options={commitOptions}
              />
              <span className="pb-2 text-[12.5px] text-muted">→</span>
              <ThemedSelect
                id="git-compare-to"
                ariaLabel="To commit"
                compact
                value={toCommit}
                onChange={setToCommit}
                options={commitOptions}
              />
            </>
          )}
        </div>
      </Card>

      <DiffView
        diff={diff}
        emptyTitle="No changes found"
        emptyDetail={
          mode === 'working'
            ? 'Your working tree matches HEAD. Edit any JSON/YAML file under Files & Changes.'
            : 'The selected refs point to identical API definitions.'
        }
      />
    </div>
  );
}
