import { Badge, Button, Card, Field, Note, PasswordInput } from '@bhramastra/ui';
import type { GitProvider, GitRepository } from '@bhramastra/api-contracts';
import {
  createGitRemoteClient,
  parseRemoteUrl,
  providerDisplayName,
  type RemoteBranchInfo,
  type RemoteCommitInfo,
} from '@bhramastra/api-core';
import { CheckCircle2, Globe, Link2, Unlink } from 'lucide-react';
import { useState } from 'react';
import {
  buildRemoteConfig,
  clearSessionGitToken,
  getSessionGitToken,
  setSessionGitToken,
} from '../../domain/nativeGit';
import { useFeedback } from '../../shared/feedback';
import { H2, H3 } from '../../shared/layout';
import { shortDate } from './gitBadges';

const PROVIDERS: ReadonlyArray<{ id: GitProvider; label: string; example: string }> = [
  { id: 'github', label: 'GitHub', example: 'https://github.com/acme/api-tests.git' },
  { id: 'gitlab', label: 'GitLab', example: 'https://gitlab.com/acme/qa/api-tests.git' },
  { id: 'azure_repos', label: 'Azure Repos', example: 'https://dev.azure.com/acme/QA/_git/api-tests' },
];

export function GitRemotesTab({
  workspaceId,
  repo,
  onRepoChange,
}: {
  workspaceId: string;
  repo: GitRepository;
  onRepoChange: (next: GitRepository, notice?: string) => Promise<void>;
}) {
  const { toast, confirm } = useFeedback();
  const [provider, setProvider] = useState<GitProvider>(repo.remote?.provider ?? 'github');
  const [remoteUrl, setRemoteUrl] = useState(repo.remote?.remoteUrl ?? '');
  const [ownerOrOrg, setOwnerOrOrg] = useState(repo.remote?.ownerOrOrg ?? '');
  const [project, setProject] = useState(repo.remote?.project ?? '');
  const [repository, setRepository] = useState(repo.remote?.repository ?? '');
  const [defaultBranch, setDefaultBranch] = useState(repo.remote?.defaultBranch ?? 'main');
  const [basePath, setBasePath] = useState(repo.remote?.basePath ?? 'bhramastra-api');
  const [apiBaseUrl, setApiBaseUrl] = useState(repo.remote?.apiBaseUrl ?? '');
  const [token, setToken] = useState(() => getSessionGitToken(workspaceId));

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [remoteBranches, setRemoteBranches] = useState<RemoteBranchInfo[]>([]);
  const [remoteCommits, setRemoteCommits] = useState<RemoteCommitInfo[]>([]);

  const handleParseUrl = () => {
    const parsed = parseRemoteUrl(remoteUrl, provider);
    if (!parsed) {
      toast('Could not parse this URL. Use an HTTPS or SSH GitHub, GitLab, or Azure Repos URL.', 'error');
      return;
    }
    setProvider(parsed.provider);
    setOwnerOrOrg(parsed.ownerOrOrg);
    setProject(parsed.project ?? '');
    setRepository(parsed.repository);
    setApiBaseUrl(parsed.apiBaseUrl ?? '');
    toast(`Detected ${providerDisplayName(parsed.provider)}: ${parsed.ownerOrOrg}/${parsed.repository}`);
  };

  const buildConfig = () => buildRemoteConfig({
    provider,
    remoteUrl,
    ownerOrOrg,
    project,
    repository,
    defaultBranch,
    basePath,
    apiBaseUrl,
    existing: repo.remote,
  });

  const handleSave = async () => {
    if (!remoteUrl.trim() || !ownerOrOrg.trim() || !repository.trim()) {
      toast('Enter the remote URL, owner/organization, and repository name.', 'error');
      return;
    }
    // Keep access token strictly in session memory — never inside repo config or localStorage.
    setSessionGitToken(workspaceId, token);
    const remote = buildConfig();
    await onRepoChange({ ...repo, remote }, `Connected ${providerDisplayName(remote.provider)} remote`);
  };

  const handleDisconnect = async () => {
    const ok = await confirm({
      title: 'Disconnect remote repository?',
      text: 'Local commits, branches, and pull requests remain intact. Your in-memory session token will be cleared.',
      confirm: 'Disconnect',
    });
    if (!ok) return;
    clearSessionGitToken(workspaceId);
    setToken('');
    setRemoteBranches([]);
    setRemoteCommits([]);
    setTestResult(null);
    await onRepoChange({ ...repo, remote: null }, 'Disconnected remote repository');
  };

  const handleTestConnection = async () => {
    if (!ownerOrOrg.trim() || !repository.trim()) {
      toast('Fill in owner/organization and repository name first.', 'error');
      return;
    }
    setSessionGitToken(workspaceId, token);
    const remote = buildConfig();
    setTesting(true);
    setTestResult(null);
    try {
      const client = createGitRemoteClient();
      const res = await client.testConnection(remote, token);
      if (!res.ok) {
        setTestResult({ ok: false, text: res.error });
        return;
      }
      setTestResult({
        ok: true,
        text: `Connected to ${res.data.fullName} (default branch: ${res.data.defaultBranch}).`,
      });
      const [br, cm] = await Promise.all([
        client.listBranches(remote, token),
        client.listCommits(remote, token, res.data.defaultBranch),
      ]);
      if (br.ok) setRemoteBranches(br.data);
      if (cm.ok) setRemoteCommits(cm.data);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className={H2}>GitHub, GitLab & Azure Repos integration</h2>
            <p className="m-0 text-[12.5px] text-muted">
              Connect your team repository to browse remote branches, view commits, and sync Pull / Merge Requests.
            </p>
          </div>
          {repo.remote && (
            <Badge tone="success">
              <CheckCircle2 size={12} aria-hidden="true" /> {providerDisplayName(repo.remote.provider)} connected
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Git provider">
          {PROVIDERS.map((item) => (
            <Button
              key={item.id}
              variant={provider === item.id ? 'primary' : 'ghost'}
              onClick={() => setProvider(item.id)}
            >
              <Globe size={14} aria-hidden="true" />
              {item.label}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-2.5">
          <div className="min-w-[260px] flex-1">
            <Field label="Repository URL (HTTPS or SSH)" id="git-remote-url">
              <input
                id="git-remote-url"
                type="text"
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                placeholder={PROVIDERS.find((p) => p.id === provider)?.example}
                className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-[family-name:var(--font-mono)] text-[12.5px] text-text outline-none focus:border-accent"
              />
            </Field>
          </div>
          <Button variant="ghost" onClick={handleParseUrl}>Auto-fill from URL</Button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          <Field label={provider === 'azure_repos' ? 'Organization' : provider === 'gitlab' ? 'Group / Namespace' : 'Owner / Organization'} id="git-remote-owner">
            <input
              id="git-remote-owner"
              type="text"
              value={ownerOrOrg}
              onChange={(e) => setOwnerOrOrg(e.target.value)}
              placeholder="acme"
              className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none focus:border-accent"
            />
          </Field>
          {(provider === 'azure_repos' || provider === 'gitlab') && (
            <Field label={provider === 'azure_repos' ? 'Project' : 'Subgroup (optional)'} id="git-remote-project">
              <input
                id="git-remote-project"
                type="text"
                value={project}
                onChange={(e) => setProject(e.target.value)}
                placeholder={provider === 'azure_repos' ? 'QA-Platform' : 'platform'}
                className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none focus:border-accent"
              />
            </Field>
          )}
          <Field label="Repository name" id="git-remote-repo">
            <input
              id="git-remote-repo"
              type="text"
              value={repository}
              onChange={(e) => setRepository(e.target.value)}
              placeholder="api-tests"
              className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none focus:border-accent"
            />
          </Field>
          <Field label="Default branch" id="git-remote-branch">
            <input
              id="git-remote-branch"
              type="text"
              value={defaultBranch}
              onChange={(e) => setDefaultBranch(e.target.value)}
              placeholder="main"
              className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-[family-name:var(--font-mono)] text-[13px] text-text outline-none focus:border-accent"
            />
          </Field>
          <Field label="Folder inside repo" id="git-remote-basepath">
            <input
              id="git-remote-basepath"
              type="text"
              value={basePath}
              onChange={(e) => setBasePath(e.target.value)}
              placeholder="bhramastra-api"
              className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-[family-name:var(--font-mono)] text-[13px] text-text outline-none focus:border-accent"
            />
          </Field>
          <Field label="Self-hosted API base URL (optional)" id="git-remote-apibase">
            <input
              id="git-remote-apibase"
              type="text"
              value={apiBaseUrl}
              onChange={(e) => setApiBaseUrl(e.target.value)}
              placeholder="Leave blank for cloud provider"
              className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-[family-name:var(--font-mono)] text-[12.5px] text-text outline-none focus:border-accent"
            />
          </Field>
        </div>

        <Field label="Personal Access Token (session memory only)" id="git-remote-token">
          <PasswordInput
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Never saved to disk, localStorage, Supabase, or repository files"
          />
        </Field>

        <Note>
          Security: access tokens stay in browser memory only and are cleared when you reload or disconnect.
          Repository files are scanned for hardcoded secrets before every commit.
        </Note>

        {testResult && (
          <Note tone={testResult.ok ? 'success' : 'error'} live="polite">
            {testResult.text}
          </Note>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {repo.remote && (
            <Button variant="ghost" onClick={() => void handleDisconnect()}>
              <Unlink size={14} aria-hidden="true" />
              Disconnect
            </Button>
          )}
          <Button variant="ghost" disabled={testing} onClick={() => void handleTestConnection()}>
            {testing ? 'Testing…' : 'Test connection & fetch'}
          </Button>
          <Button variant="primary" onClick={() => void handleSave()}>
            <Link2 size={14} aria-hidden="true" />
            Save remote
          </Button>
        </div>
      </Card>

      {(remoteBranches.length > 0 || remoteCommits.length > 0) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="p-4">
            <h3 className={`${H3} mb-2`}>Remote branches ({remoteBranches.length})</h3>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[12.5px]">
              {remoteBranches.map((b) => (
                <li key={b.name} className="flex items-center justify-between gap-2 border-t border-line/60 pt-1.5">
                  <code className="font-[family-name:var(--font-mono)] text-text">{b.name}</code>
                  <span className="flex items-center gap-1.5">
                    {b.isProtected && <Badge tone="success">Protected</Badge>}
                    <code className="text-[11px] text-muted">{b.sha.slice(0, 7)}</code>
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-4">
            <h3 className={`${H3} mb-2`}>Recent remote commits ({remoteCommits.length})</h3>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[12.5px]">
              {remoteCommits.map((c) => (
                <li key={c.sha} className="flex flex-col border-t border-line/60 pt-1.5">
                  <span className="font-medium text-text">{c.message}</span>
                  <span className="text-[11.5px] text-muted">
                    <code>{c.shortSha}</code> · {c.authorName} · {shortDate(c.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}
