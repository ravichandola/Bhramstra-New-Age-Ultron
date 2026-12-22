import type { GitRemoteConfig } from '@bhramastra/api-contracts';
import { buildNewPullRequestUrl, parseRemoteUrl } from './remote.ts';

export interface RemoteBranchInfo {
  name: string;
  sha: string;
  isProtected?: boolean;
}

export interface RemoteCommitInfo {
  sha: string;
  shortSha: string;
  message: string;
  authorName: string;
  createdAt: string;
}

export interface RemotePullRequestResult {
  number: number;
  url: string;
  title: string;
}

export type RemoteCallResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number };

export interface GitRemoteClientOptions {
  fetchImpl?: typeof fetch;
}

function cleanBase(url: string): string {
  return url.replace(/\/+$/, '');
}

function resolveApiBase(remote: GitRemoteConfig): string {
  if (remote.apiBaseUrl?.trim()) return cleanBase(remote.apiBaseUrl.trim());
  const parsed = parseRemoteUrl(remote.remoteUrl, remote.provider);
  if (parsed?.apiBaseUrl) return cleanBase(parsed.apiBaseUrl);
  if (remote.provider === 'gitlab') return 'https://gitlab.com/api/v4';
  if (remote.provider === 'azure_repos') return 'https://dev.azure.com';
  return 'https://api.github.com';
}

function buildAuthHeaders(remote: GitRemoteConfig, token: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const trimmed = token.trim();
  if (!trimmed) return headers;
  if (remote.provider === 'gitlab') {
    headers['PRIVATE-TOKEN'] = trimmed;
  } else if (remote.provider === 'azure_repos') {
    const encoded = typeof globalThis.btoa === 'function'
      ? globalThis.btoa(`:${trimmed}`)
      : '';
    headers.Authorization = encoded ? `Basic ${encoded}` : `Bearer ${trimmed}`;
  } else {
    headers.Authorization = `Bearer ${trimmed}`;
  }
  return headers;
}

function gitlabProjectPath(remote: GitRemoteConfig): string {
  const projectParts = remote.project
    ? remote.project.split('/').filter(Boolean)
    : [];
  const namespace = projectParts.length > 0
    ? (projectParts[0] === remote.ownerOrOrg ? projectParts : [remote.ownerOrOrg, ...projectParts])
    : [remote.ownerOrOrg];
  return encodeURIComponent([...namespace, remote.repository].filter(Boolean).join('/'));
}

function azureRepoBase(remote: GitRemoteConfig): string {
  const base = resolveApiBase(remote);
  const org = encodeURIComponent(remote.ownerOrOrg);
  const project = encodeURIComponent(remote.project || remote.ownerOrOrg);
  const repo = encodeURIComponent(remote.repository);
  return `${base}/${org}/${project}/_apis/git/repositories/${repo}`;
}

/** Never leak tokens or raw Authorization headers in network error messages. */
function safeErrorMessage(status: number, provider: GitRemoteConfig['provider'], action: string): string {
  if (status === 401 || status === 403) {
    return `${provider === 'azure_repos' ? 'Azure Repos' : provider === 'gitlab' ? 'GitLab' : 'GitHub'} rejected credentials for ${action} (HTTP ${status}). Check your session token and repository permissions.`;
  }
  if (status === 404) {
    return `Repository or endpoint not found while trying to ${action} (HTTP 404). Verify URL, project, and branch name.`;
  }
  return `Remote request failed during ${action} (HTTP ${status}).`;
}

async function requestJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  provider: GitRemoteConfig['provider'],
  action: string,
): Promise<RemoteCallResult<T>> {
  try {
    const res = await fetchImpl(url, init);
    if (!res.ok) {
      return { ok: false, status: res.status, error: safeErrorMessage(res.status, provider, action) };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    return { ok: false, error: `Could not reach ${provider} (${detail}).` };
  }
}

/**
 * Real REST API client for GitHub, GitLab (v4), and Azure Repos (7.1).
 * The personal access token is passed per call from session memory and is NEVER persisted or logged.
 */
export function createGitRemoteClient(options: GitRemoteClientOptions = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  return {
    async testConnection(
      remote: GitRemoteConfig,
      token: string,
    ): Promise<RemoteCallResult<{ defaultBranch: string; fullName: string }>> {
      const headers = buildAuthHeaders(remote, token);
      if (remote.provider === 'github') {
        const url = `${resolveApiBase(remote)}/repos/${encodeURIComponent(remote.ownerOrOrg)}/${encodeURIComponent(remote.repository)}`;
        const result = await requestJson<{ default_branch?: string; full_name?: string }>(
          fetchImpl, url, { method: 'GET', headers }, remote.provider, 'test connection',
        );
        if (!result.ok) return result;
        return {
          ok: true,
          data: {
            defaultBranch: result.data.default_branch ?? remote.defaultBranch,
            fullName: result.data.full_name ?? `${remote.ownerOrOrg}/${remote.repository}`,
          },
        };
      }
      if (remote.provider === 'gitlab') {
        const url = `${resolveApiBase(remote)}/projects/${gitlabProjectPath(remote)}`;
        const result = await requestJson<{ default_branch?: string; path_with_namespace?: string }>(
          fetchImpl, url, { method: 'GET', headers }, remote.provider, 'test connection',
        );
        if (!result.ok) return result;
        return {
          ok: true,
          data: {
            defaultBranch: result.data.default_branch ?? remote.defaultBranch,
            fullName: result.data.path_with_namespace ?? `${remote.ownerOrOrg}/${remote.repository}`,
          },
        };
      }
      const url = `${azureRepoBase(remote)}?api-version=7.1`;
      const result = await requestJson<{ defaultBranch?: string; name?: string }>(
        fetchImpl, url, { method: 'GET', headers }, remote.provider, 'test connection',
      );
      if (!result.ok) return result;
      return {
        ok: true,
        data: {
          defaultBranch: (result.data.defaultBranch ?? remote.defaultBranch).replace(/^refs\/heads\//, ''),
          fullName: `${remote.ownerOrOrg}/${remote.project ?? ''}/${result.data.name ?? remote.repository}`.replace(/\/+/g, '/'),
        },
      };
    },

    async listBranches(remote: GitRemoteConfig, token: string): Promise<RemoteCallResult<RemoteBranchInfo[]>> {
      const headers = buildAuthHeaders(remote, token);
      if (remote.provider === 'github') {
        const url = `${resolveApiBase(remote)}/repos/${encodeURIComponent(remote.ownerOrOrg)}/${encodeURIComponent(remote.repository)}/branches?per_page=50`;
        const result = await requestJson<Array<{ name: string; commit: { sha: string }; protected?: boolean }>>(
          fetchImpl, url, { method: 'GET', headers }, remote.provider, 'list branches',
        );
        if (!result.ok) return result;
        return {
          ok: true,
          data: result.data.map((b) => ({ name: b.name, sha: b.commit.sha, isProtected: b.protected })),
        };
      }
      if (remote.provider === 'gitlab') {
        const url = `${resolveApiBase(remote)}/projects/${gitlabProjectPath(remote)}/repository/branches?per_page=50`;
        const result = await requestJson<Array<{ name: string; commit: { id: string }; protected?: boolean }>>(
          fetchImpl, url, { method: 'GET', headers }, remote.provider, 'list branches',
        );
        if (!result.ok) return result;
        return {
          ok: true,
          data: result.data.map((b) => ({ name: b.name, sha: b.commit.id, isProtected: b.protected })),
        };
      }
      const url = `${azureRepoBase(remote)}/refs?filter=heads/&api-version=7.1`;
      const result = await requestJson<{ value?: Array<{ name: string; objectId: string }> }>(
        fetchImpl, url, { method: 'GET', headers }, remote.provider, 'list branches',
      );
      if (!result.ok) return result;
      return {
        ok: true,
        data: (result.data.value ?? []).map((ref) => ({
          name: ref.name.replace(/^refs\/heads\//, ''),
          sha: ref.objectId,
        })),
      };
    },

    async listCommits(
      remote: GitRemoteConfig,
      token: string,
      branch = remote.defaultBranch,
    ): Promise<RemoteCallResult<RemoteCommitInfo[]>> {
      const headers = buildAuthHeaders(remote, token);
      if (remote.provider === 'github') {
        const url = `${resolveApiBase(remote)}/repos/${encodeURIComponent(remote.ownerOrOrg)}/${encodeURIComponent(remote.repository)}/commits?sha=${encodeURIComponent(branch)}&per_page=25`;
        const result = await requestJson<Array<{
          sha: string;
          commit: { message: string; author: { name: string; date: string } };
        }>>(fetchImpl, url, { method: 'GET', headers }, remote.provider, 'list commits');
        if (!result.ok) return result;
        return {
          ok: true,
          data: result.data.map((c) => ({
            sha: c.sha,
            shortSha: c.sha.slice(0, 7),
            message: c.commit.message.split('\n')[0] ?? c.commit.message,
            authorName: c.commit.author.name,
            createdAt: c.commit.author.date,
          })),
        };
      }
      if (remote.provider === 'gitlab') {
        const url = `${resolveApiBase(remote)}/projects/${gitlabProjectPath(remote)}/repository/commits?ref_name=${encodeURIComponent(branch)}&per_page=25`;
        const result = await requestJson<Array<{
          id: string;
          short_id?: string;
          title?: string;
          message: string;
          author_name: string;
          created_at: string;
        }>>(fetchImpl, url, { method: 'GET', headers }, remote.provider, 'list commits');
        if (!result.ok) return result;
        return {
          ok: true,
          data: result.data.map((c) => ({
            sha: c.id,
            shortSha: c.short_id ?? c.id.slice(0, 7),
            message: c.title ?? (c.message.split('\n')[0] ?? c.message),
            authorName: c.author_name,
            createdAt: c.created_at,
          })),
        };
      }
      const url = `${azureRepoBase(remote)}/commits?searchCriteria.itemVersion.version=${encodeURIComponent(branch)}&$top=25&api-version=7.1`;
      const result = await requestJson<{
        value?: Array<{
          commitId: string;
          comment: string;
          author: { name: string; date: string };
        }>;
      }>(fetchImpl, url, { method: 'GET', headers }, remote.provider, 'list commits');
      if (!result.ok) return result;
      return {
        ok: true,
        data: (result.data.value ?? []).map((c) => ({
          sha: c.commitId,
          shortSha: c.commitId.slice(0, 7),
          message: c.comment.split('\n')[0] ?? c.comment,
          authorName: c.author.name,
          createdAt: c.author.date,
        })),
      };
    },

    async openPullRequest(
      remote: GitRemoteConfig,
      token: string,
      input: { title: string; description: string; sourceBranch: string; targetBranch: string },
    ): Promise<RemoteCallResult<RemotePullRequestResult>> {
      const headers = buildAuthHeaders(remote, token);
      if (remote.provider === 'github') {
        const url = `${resolveApiBase(remote)}/repos/${encodeURIComponent(remote.ownerOrOrg)}/${encodeURIComponent(remote.repository)}/pulls`;
        const result = await requestJson<{ number: number; html_url: string; title: string }>(
          fetchImpl,
          url,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              title: input.title,
              body: input.description,
              head: input.sourceBranch,
              base: input.targetBranch,
            }),
          },
          remote.provider,
          'open pull request',
        );
        if (!result.ok) return result;
        return {
          ok: true,
          data: { number: result.data.number, url: result.data.html_url, title: result.data.title },
        };
      }
      if (remote.provider === 'gitlab') {
        const url = `${resolveApiBase(remote)}/projects/${gitlabProjectPath(remote)}/merge_requests`;
        const result = await requestJson<{ iid: number; web_url: string; title: string }>(
          fetchImpl,
          url,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              title: input.title,
              description: input.description,
              source_branch: input.sourceBranch,
              target_branch: input.targetBranch,
            }),
          },
          remote.provider,
          'open merge request',
        );
        if (!result.ok) return result;
        return {
          ok: true,
          data: { number: result.data.iid, url: result.data.web_url, title: result.data.title },
        };
      }
      const url = `${azureRepoBase(remote)}/pullrequests?api-version=7.1`;
      const result = await requestJson<{ pullRequestId: number; url?: string; title: string }>(
        fetchImpl,
        url,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            title: input.title,
            description: input.description,
            sourceRefName: `refs/heads/${input.sourceBranch}`,
            targetRefName: `refs/heads/${input.targetBranch}`,
          }),
        },
        remote.provider,
        'open pull request',
      );
      if (!result.ok) return result;
      return {
        ok: true,
        data: {
          number: result.data.pullRequestId,
          url: result.data.url ?? buildNewPullRequestUrl(remote, input.sourceBranch, input.targetBranch, input.title),
          title: result.data.title,
        },
      };
    },
  };
}
