import { Badge, Button, EmptyState, Note } from '@bhramastra/ui';
import type { GitFileFormat, GitRepository } from '@bhramastra/api-contracts';
import { computeWorkingDiff, upsertWorkingFile } from '@bhramastra/api-core';
import { GitBranch, GitPullRequest, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import {
  buildWorkspaceRepoFiles,
  type SyncableEnvironment,
  type SyncableRequest,
  type SyncableSpec,
  type SyncableSuite,
} from '../../domain/nativeGit';
import { folderOptions } from '../../domain/savedRequests';
import { isAdmin } from '../../domain/workspace';
import { useFeedback } from '../../shared/feedback';
import { LinkButton, LoadError, Loading, PageHead, Tabs } from '../../shared/layout';
import { message } from '../../shared/useLoad';
import { GitBranchesTab } from './GitBranchesTab';
import { GitChangesTab } from './GitChangesTab';
import { GitCompareTab } from './GitCompareTab';
import { GitHistoryTab } from './GitHistoryTab';
import { GitPullRequestsTab } from './GitPullRequestsTab';
import { GitRemotesTab } from './GitRemotesTab';

type Tab = 'changes' | 'compare' | 'branches' | 'history' | 'prs' | 'remotes';

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'changes', label: 'Files & Changes' },
  { id: 'compare', label: 'Compare' },
  { id: 'branches', label: 'Branches' },
  { id: 'history', label: 'History & Rollback' },
  { id: 'prs', label: 'Pull Requests' },
  { id: 'remotes', label: 'Remotes' },
];

/**
 * 1.3 Native Git — Manage API requests, collections, specs, environments, and tests
 * as human-readable JSON/YAML files with commit history, branches, diffing,
 * pull request review/merge/CI pipelines, rollback, and GitHub/GitLab/Azure Repos integration.
 */
export function NativeGitPage({ workspace, workbench, me, go }: ScreenProps) {
  const { nativeGit, savedRequests, apiSuites, environments, specHub } = useServices();
  const { toast, confirm } = useFeedback();
  const enabled = workbench?.access.state === 'ready' && workbench.access.enabled;

  const [repo, setRepo] = useState<GitRepository | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('changes');
  const [syncing, setSyncing] = useState(false);
  const [prPrefill, setPrPrefill] = useState<{ sourceBranch: string; targetBranch: string } | null>(null);

  const authorName = me.name || me.email || 'Developer';
  const authorEmail = me.email || '';

  const loadRepo = async () => {
    if (!nativeGit || !enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const existing = await nativeGit.load(workspace.id);
      setRepo(existing);
    } catch (err) {
      setLoadError(message(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRepo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id, enabled, nativeGit]);

  const diff = useMemo(() => (repo ? computeWorkingDiff(repo) : null), [repo]);

  if (!nativeGit || !enabled) {
    return (
      <>
        <PageHead
          title="Native Git"
          lead="Manage API requests, collections, specs, and tests in Git-ready JSON/YAML files with branches, PR reviews, rollback, and GitHub/GitLab/Azure Repos."
        />
        {!workbench || workbench.access.state === 'loading' ? (
          <Loading>Checking workspace access…</Loading>
        ) : workbench.access.state === 'error' ? (
          <LoadError what="API Workbench access" error={workbench.access.error} onRetry={workbench.reload} />
        ) : (
          <Note>
            API Workbench is off for this workspace.{' '}
            {isAdmin(workspace.role) ? <LinkButton onClick={() => go('features')}>Open workspace features</LinkButton> : 'Ask a workspace admin to enable it.'}
          </Note>
        )}
      </>
    );
  }

  const persistRepo = async (next: GitRepository, notice?: string) => {
    try {
      const saved = await nativeGit.save(workspace.id, next);
      setRepo(saved);
      if (notice) toast(notice);
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const handleInitStarter = async () => {
    try {
      const starter = await nativeGit.initStarter(workspace.id, authorName, authorEmail);
      setRepo(starter);
      toast('Initialized starter Git repository with Login API, staging environment, suite, and spec.');
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const handleResetRepo = async () => {
    const ok = await confirm({
      title: 'Reset local Native Git repository?',
      text: 'This replaces local branches, commits, and pull requests with a fresh starter repository.',
      confirm: 'Reset repository',
      kind: 'danger',
    });
    if (!ok) return;
    try {
      const fresh = await nativeGit.reset(workspace.id, authorName, authorEmail);
      setRepo(fresh);
      setTab('changes');
      toast('Reset repository to starter state.');
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const handleSyncFromWorkspace = async (format: GitFileFormat) => {
    if (!repo) return;
    setSyncing(true);
    try {
      const reqs: SyncableRequest[] = [];
      const suites: SyncableSuite[] = [];
      const envs: SyncableEnvironment[] = [];
      const specs: SyncableSpec[] = [];

      const tree = await savedRequests.tree(workspace.id).catch(() => ({ folders: [], requests: [] }));
      const pathByFolder = new Map(folderOptions(tree).map((o) => [o.id, o.path]));
      for (const summary of tree.requests.slice(0, 60)) {
        const opened = await savedRequests.open(workspace.id, summary.id).catch(() => null);
        if (opened?.content) {
          reqs.push({
            id: opened.id,
            name: opened.name,
            folderPath: pathByFolder.get(opened.folderId) ?? 'General',
            revision: opened.revision,
            content: opened.content,
          });
        }
      }

      if (apiSuites) {
        const list = await apiSuites.list(workspace.id).catch(() => []);
        for (const s of list.slice(0, 30)) {
          const opened = await apiSuites.open(workspace.id, s.id).catch(() => null);
          if (opened?.definition) {
            suites.push({
              id: opened.id,
              name: opened.name,
              revision: opened.revision,
              approvedRevision: opened.approvedRevision,
              steps: opened.definition.steps,
            });
          }
        }
      }

      if (environments) {
        const list = await environments.list(workspace.id).catch(() => []);
        for (const e of list.slice(0, 20)) {
          const opened = await environments.get(workspace.id, e.id).catch(() => null);
          if (opened) {
            const valuesRecord: Record<string, string | { secret: string }> = {};
            for (const entry of opened.values) {
              if (entry.enabled) valuesRecord[entry.key] = entry.value;
            }
            envs.push({
              id: opened.id,
              name: opened.name,
              kind: opened.kind,
              allowedHosts: opened.allowedHosts,
              values: valuesRecord,
            });
          }
        }
      }

      if (specHub) {
        const list = await specHub.list(workspace.id).catch(() => []);
        for (const sp of list.slice(0, 20)) {
          const doc = await specHub.get(workspace.id, sp.id).catch(() => null);
          const latest = doc?.revisions[doc.revisions.length - 1];
          if (doc && latest) {
            specs.push({
              id: doc.id,
              title: doc.title,
              version: latest.version,
              source: latest.source,
              format: latest.format,
            });
          }
        }
      }

      const generated = buildWorkspaceRepoFiles({
        basePath: repo.remote?.basePath ?? 'bhramastra-api',
        format,
        requests: reqs,
        suites,
        environments: envs,
        specs,
      });

      if (generated.length === 0) {
        toast('No saved requests, suites, environments, or specs found to sync yet.');
        return;
      }

      let nextRepo = repo;
      for (const file of generated) {
        const res = upsertWorkingFile(nextRepo, file);
        if (res.ok) nextRepo = res.repo;
      }
      await persistRepo(
        nextRepo,
        `Synced ${generated.length} workspace file${generated.length === 1 ? '' : 's'} as ${format.toUpperCase()}`,
      );
    } catch (err) {
      toast(message(err), 'error');
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return (
      <>
        <PageHead title="Native Git" lead="Version control for API requests, collections, specs, and tests." />
        <Loading>Loading repository…</Loading>
      </>
    );
  }

  if (loadError) {
    return (
      <>
        <PageHead title="Native Git" lead="Version control for API requests, collections, specs, and tests." />
        <LoadError what="Native Git repository" error={loadError} onRetry={() => void loadRepo()} />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHead
        title="Native Git"
        lead="Keep API requests, collections, OpenAPI specs, environments, and tests in readable JSON/YAML with Git branches, PR reviews, rollback, and CI checks."
      >
        {repo && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">
              <GitBranch size={12} aria-hidden="true" /> {repo.currentBranch}
            </Badge>
            {diff && diff.files.length > 0 && (
              <Badge tone="warning">{diff.files.length} changed</Badge>
            )}
            <Button variant="ghost" onClick={() => void handleResetRepo()}>
              <RotateCcw size={14} aria-hidden="true" />
              Reset
            </Button>
            <Button variant="primary" onClick={() => setTab('prs')}>
              <GitPullRequest size={14} aria-hidden="true" />
              Pull Requests ({repo.pullRequests.length})
            </Button>
          </div>
        )}
      </PageHead>

      {!repo ? (
        <EmptyState
          testId="native-git-empty"
          icon={GitBranch}
          title="Initialize your Native Git repository"
          hint="Track API requests, collections, specs, and tests in clean JSON/YAML files. Create branches, compare diffs, raise pull requests for review, run CI pipelines on merge, rollback safely, and connect GitHub, GitLab, or Azure Repos."
          action={{ label: 'Initialize starter repository', onClick: () => void handleInitStarter() }}
        />
      ) : (
        <>
          <Tabs name="native-git" label="Native Git views" tabs={TABS} current={tab} onPick={setTab} />

          <div role="tabpanel" id={`native-git-panel-${tab}`} aria-labelledby={`native-git-tab-${tab}`}>
            {tab === 'changes' && diff && (
              <GitChangesTab
                repo={repo}
                diff={diff}
                authorName={authorName}
                authorEmail={authorEmail}
                syncing={syncing}
                onRepoChange={persistRepo}
                onSyncFromWorkspace={handleSyncFromWorkspace}
                onCreateBranchShortcut={() => setTab('branches')}
              />
            )}
            {tab === 'compare' && <GitCompareTab repo={repo} />}
            {tab === 'branches' && (
              <GitBranchesTab
                repo={repo}
                dirtyCount={diff?.files.length ?? 0}
                authorName={authorName}
                onRepoChange={persistRepo}
                onStartPr={(sourceBranch, targetBranch) => {
                  setPrPrefill({ sourceBranch, targetBranch });
                  setTab('prs');
                }}
              />
            )}
            {tab === 'history' && (
              <GitHistoryTab
                repo={repo}
                authorName={authorName}
                authorEmail={authorEmail}
                onRepoChange={persistRepo}
              />
            )}
            {tab === 'prs' && (
              <GitPullRequestsTab
                workspaceId={workspace.id}
                repo={repo}
                authorName={authorName}
                authorEmail={authorEmail}
                prefill={prPrefill}
                onClearPrefill={() => setPrPrefill(null)}
                onRepoChange={persistRepo}
              />
            )}
            {tab === 'remotes' && (
              <GitRemotesTab workspaceId={workspace.id} repo={repo} onRepoChange={persistRepo} />
            )}
          </div>
        </>
      )}
    </div>
  );
}
