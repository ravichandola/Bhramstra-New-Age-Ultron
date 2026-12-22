import { NATIVE_GIT_LIMITS, type GitProvider, type GitRemoteConfig } from '@bhramastra/api-contracts';

export interface ParsedRemoteUrl {
  provider: GitProvider;
  ownerOrOrg: string;
  project?: string;
  repository: string;
  webUrl: string;
  apiBaseUrl?: string;
}

/** Validates a relative POSIX path inside a Git repository without traversal or control characters. */
export function isValidRepoPath(rawPath: string): boolean {
  const path = rawPath.trim();
  if (!path || path.length > NATIVE_GIT_LIMITS.maxPathChars) return false;
  if (path.startsWith('/') || path.endsWith('/') || path.includes('\\')) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  const parts = path.split('/');
  return parts.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

/** Validates a Git branch name against ref naming rules and path safety. */
export function isValidBranchName(rawName: string): boolean {
  const name = rawName.trim();
  if (!name || name.length > NATIVE_GIT_LIMITS.maxBranchNameChars) return false;
  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name.endsWith('.lock')) return false;
  if (name.includes('..') || name.includes('//') || name.includes('@{')) return false;
  if (/[\s~^:?*[\]\\]/.test(name)) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return false;
  if (name === 'HEAD') return false;
  return /^[A-Za-z0-9._/-]+$/.test(name);
}

/** Slugifies a label into a safe branch name segment. */
export function toBranchSlug(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-/]+|[-/.]+$/g, '')
    .slice(0, 80) || 'feature-update';
}

function stripGitSuffix(name: string): string {
  return name.replace(/\.git$/i, '').replace(/\/+$/, '');
}

/**
 * Parses HTTPS or SSH URLs for GitHub, GitLab (including nested groups),
 * and Azure Repos (`dev.azure.com` and `*.visualstudio.com`).
 */
export function parseRemoteUrl(rawUrl: string, preferredProvider?: GitProvider): ParsedRemoteUrl | null {
  const input = rawUrl.trim();
  if (!input) return null;

  let host = '';
  let pathname = '';

  const sshMatch = input.match(/^git@([^:]+):(.+)$/i);
  if (sshMatch) {
    host = sshMatch[1]!.toLowerCase();
    pathname = sshMatch[2]!;
  } else {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    host = url.host.toLowerCase();
    pathname = url.pathname.replace(/^\/+/, '');
  }

  pathname = stripGitSuffix(pathname);
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length < 2) return null;

  const isAzureHost = host === 'dev.azure.com' || host.endsWith('.visualstudio.com') || preferredProvider === 'azure_repos';
  const isGitLabHost = host.includes('gitlab') || preferredProvider === 'gitlab';
  const isGitHubHost = host.includes('github') || preferredProvider === 'github';

  if (isAzureHost) {
    // Format 1: https://dev.azure.com/{org}/{project}/_git/{repo}
    const gitIdx = parts.indexOf('_git');
    if (gitIdx >= 2 && parts[gitIdx + 1]) {
      const org = decodeURIComponent(parts[0]!);
      const project = decodeURIComponent(parts.slice(1, gitIdx).join('/'));
      const repository = decodeURIComponent(parts[gitIdx + 1]!);
      return {
        provider: 'azure_repos',
        ownerOrOrg: org,
        project,
        repository,
        webUrl: `https://${host}/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repository)}`,
        apiBaseUrl: host === 'dev.azure.com' ? 'https://dev.azure.com' : `https://${host}`,
      };
    }
    // Format 2: https://{org}.visualstudio.com/{project}/_git/{repo}
    if (host.endsWith('.visualstudio.com') && gitIdx >= 1 && parts[gitIdx + 1]) {
      const org = host.replace(/\.visualstudio\.com$/i, '');
      const project = decodeURIComponent(parts[0]!);
      const repository = decodeURIComponent(parts[gitIdx + 1]!);
      return {
        provider: 'azure_repos',
        ownerOrOrg: org,
        project,
        repository,
        webUrl: `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repository)}`,
        apiBaseUrl: 'https://dev.azure.com',
      };
    }
    // Fallback for generic org/project/repo Azure DevOps URLs
    if (parts.length >= 3) {
      const org = decodeURIComponent(parts[0]!);
      const project = decodeURIComponent(parts[1]!);
      const repository = decodeURIComponent(parts[2]!);
      return {
        provider: 'azure_repos',
        ownerOrOrg: org,
        project,
        repository,
        webUrl: `https://${host}/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repository)}`,
        apiBaseUrl: host === 'dev.azure.com' ? 'https://dev.azure.com' : `https://${host}`,
      };
    }
    return null;
  }

  if (isGitLabHost) {
    const repository = decodeURIComponent(parts[parts.length - 1]!);
    const namespace = parts.slice(0, -1).map(decodeURIComponent);
    const ownerOrOrg = namespace[0]!;
    const project = namespace.length > 1 ? namespace.join('/') : undefined;
    const fullPath = [...namespace, repository].map(encodeURIComponent).join('/');
    return {
      provider: 'gitlab',
      ownerOrOrg,
      ...(project ? { project } : {}),
      repository,
      webUrl: `https://${host}/${fullPath}`,
      apiBaseUrl: `https://${host}/api/v4`,
    };
  }

  if (isGitHubHost) {
    const ownerOrOrg = decodeURIComponent(parts[0]!);
    const repository = decodeURIComponent(parts[1]!);
    const isPublicGitHub = host === 'github.com';
    return {
      provider: 'github',
      ownerOrOrg,
      repository,
      webUrl: `https://${host}/${encodeURIComponent(ownerOrOrg)}/${encodeURIComponent(repository)}`,
      apiBaseUrl: isPublicGitHub ? 'https://api.github.com' : `https://${host}/api/v3`,
    };
  }

  return null;
}

/** Builds a web URL pointing to a branch on the connected remote provider. */
export function buildBranchWebUrl(remote: GitRemoteConfig, branch: string): string {
  const parsed = parseRemoteUrl(remote.remoteUrl, remote.provider);
  const base = parsed?.webUrl ?? remote.remoteUrl.replace(/\.git$/i, '').replace(/\/+$/, '');
  const enc = encodeURIComponent(branch);
  if (remote.provider === 'gitlab') return `${base}/-/tree/${enc}`;
  if (remote.provider === 'azure_repos') return `${base}?version=GB${enc}`;
  return `${base}/tree/${enc}`;
}

/** Builds a web URL pointing to a commit on the connected remote provider. */
export function buildCommitWebUrl(remote: GitRemoteConfig, sha: string): string {
  const parsed = parseRemoteUrl(remote.remoteUrl, remote.provider);
  const base = parsed?.webUrl ?? remote.remoteUrl.replace(/\.git$/i, '').replace(/\/+$/, '');
  const enc = encodeURIComponent(sha);
  if (remote.provider === 'gitlab') return `${base}/-/commit/${enc}`;
  if (remote.provider === 'azure_repos') return `${base}/commit/${enc}`;
  return `${base}/commit/${enc}`;
}

/** Builds a "create pull/merge request" web URL for the provider. */
export function buildNewPullRequestUrl(
  remote: GitRemoteConfig,
  sourceBranch: string,
  targetBranch: string,
  title?: string,
): string {
  const parsed = parseRemoteUrl(remote.remoteUrl, remote.provider);
  const base = parsed?.webUrl ?? remote.remoteUrl.replace(/\.git$/i, '').replace(/\/+$/, '');
  const src = encodeURIComponent(sourceBranch);
  const tgt = encodeURIComponent(targetBranch);
  if (remote.provider === 'gitlab') {
    const query = `merge_request[source_branch]=${src}&merge_request[target_branch]=${tgt}`;
    return `${base}/-/merge_requests/new?${query}`;
  }
  if (remote.provider === 'azure_repos') {
    return `${base}/pullrequestcreate?sourceRef=${src}&targetRef=${tgt}`;
  }
  const titleParam = title ? `&title=${encodeURIComponent(title)}` : '';
  return `${base}/compare/${tgt}...${src}?expand=1${titleParam}`;
}

/** Human label for each supported Git provider. */
export function providerDisplayName(provider: GitProvider): string {
  if (provider === 'github') return 'GitHub';
  if (provider === 'gitlab') return 'GitLab';
  return 'Azure Repos';
}

/** Human label for pull requests / merge requests per provider. */
export function prTerminology(provider: GitProvider | null | undefined): string {
  return provider === 'gitlab' ? 'Merge Request' : 'Pull Request';
}
