import type {
  GitFileFormat,
  GitFileKind,
  GitRemoteConfig,
  GitRepository,
  GitWorkingFile,
  SavedRequestContent,
} from '@bhramastra/api-contracts';
import { canonicalJson } from '@bhramastra/api-core';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

/** In-memory session-only token store. Tokens NEVER touch localStorage, sessionStorage, or Supabase. */
const sessionTokens = new Map<string, string>();

export function getSessionGitToken(workspaceId: string): string {
  return sessionTokens.get(workspaceId) ?? '';
}

export function setSessionGitToken(workspaceId: string, token: string): void {
  const trimmed = token.trim();
  if (!trimmed) sessionTokens.delete(workspaceId);
  else sessionTokens.set(workspaceId, trimmed);
}

export function clearSessionGitToken(workspaceId: string): void {
  sessionTokens.delete(workspaceId);
}

/** Parses either JSON or YAML text into a plain value. */
export function parseStructuredFile(content: string, format: GitFileFormat): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    if (format === 'json') {
      return { ok: true, value: JSON.parse(content) };
    }
    return { ok: true, value: parseYaml(content) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : `Invalid ${format.toUpperCase()} syntax.` };
  }
}

/** Serializes a plain value to deterministic human-readable JSON or YAML. */
export function serializeStructuredFile(value: unknown, format: GitFileFormat): string {
  if (format === 'json') {
    return canonicalJson(value);
  }
  const yamlText = stringifyYaml(value, { indent: 2, lineWidth: 100 });
  return yamlText.endsWith('\n') ? yamlText : `${yamlText}\n`;
}

/** Converts a file's content and extension between JSON and YAML. */
export function convertFileFormat(
  file: Pick<GitWorkingFile, 'path' | 'content' | 'format'>,
  targetFormat: GitFileFormat,
): { ok: true; path: string; content: string; format: GitFileFormat } | { ok: false; error: string } {
  if (file.format === targetFormat) {
    return { ok: true, path: file.path, content: file.content, format: targetFormat };
  }
  const parsed = parseStructuredFile(file.content, file.format);
  if (!parsed.ok) return parsed;
  const nextPath = file.path.replace(/\.(ya?ml|json)$/i, targetFormat === 'yaml' ? '.yaml' : '.json');
  const finalPath = nextPath === file.path ? `${file.path}.${targetFormat}` : nextPath;
  return {
    ok: true,
    path: finalPath,
    content: serializeStructuredFile(parsed.value, targetFormat),
    format: targetFormat,
  };
}

/** Safe filename slug for repository paths. */
export function slugifyPathSegment(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'item';
}

export interface SyncableRequest {
  id: string;
  name: string;
  folderPath: string;
  revision: number;
  content: SavedRequestContent;
}

export interface SyncableSuite {
  id: string;
  name: string;
  revision: number;
  approvedRevision: number | null;
  steps: ReadonlyArray<{ id: string; requestId: string; requestRevision: number; name?: string }>;
}

export interface SyncableEnvironment {
  id: string;
  name: string;
  kind: string;
  allowedHosts: readonly string[];
  values: Record<string, string | { secret: string }>;
}

export interface SyncableSpec {
  id: string;
  title: string;
  version: string;
  source: string;
  format: GitFileFormat;
}

/**
 * Serializes workspace API requests, suites, environments, and specs into
 * clean, diff-friendly human-readable JSON or YAML repository files.
 */
export function buildWorkspaceRepoFiles(input: {
  basePath?: string;
  format: GitFileFormat;
  requests: readonly SyncableRequest[];
  suites: readonly SyncableSuite[];
  environments: readonly SyncableEnvironment[];
  specs: readonly SyncableSpec[];
}): Array<{ path: string; kind: GitFileKind; format: GitFileFormat; content: string }> {
  const base = (input.basePath?.trim() || 'bhramastra-api').replace(/^\/+|\/+$/g, '');
  const ext = input.format;
  const out: Array<{ path: string; kind: GitFileKind; format: GitFileFormat; content: string }> = [];

  for (const req of input.requests) {
    const folderSlug = req.folderPath
      ? req.folderPath.split('/').map(slugifyPathSegment).filter(Boolean).join('/')
      : 'general';
    const fileSlug = slugifyPathSegment(req.name);
    const payload = {
      id: req.id,
      name: req.name,
      revision: req.revision,
      collection: req.folderPath || 'General',
      method: req.content.definition.method,
      url: req.content.definition.url,
      headers: req.content.definition.headers,
      query: req.content.definition.query,
      body: req.content.definition.body,
      auth: req.content.definition.auth,
      variables: req.content.variables,
      assertions: req.content.assertions ?? [],
      extractions: req.content.extractions ?? [],
      settings: req.content.definition.settings,
    };
    out.push({
      path: `${base}/requests/${folderSlug}/${fileSlug}.${ext}`,
      kind: 'request',
      format: input.format,
      content: serializeStructuredFile(payload, input.format),
    });
  }

  for (const suite of input.suites) {
    const payload = {
      id: suite.id,
      name: suite.name,
      revision: suite.revision,
      approvedRevision: suite.approvedRevision,
      steps: suite.steps,
    };
    out.push({
      path: `${base}/suites/${slugifyPathSegment(suite.name)}.${ext}`,
      kind: 'suite',
      format: input.format,
      content: serializeStructuredFile(payload, input.format),
    });
  }

  for (const env of input.environments) {
    const secrets: string[] = [];
    const variables: Record<string, string> = {};
    for (const [k, v] of Object.entries(env.values)) {
      if (typeof v === 'string') variables[k] = v;
      else secrets.push(v.secret);
    }
    const payload = {
      id: env.id,
      name: env.name,
      kind: env.kind,
      allowedHosts: [...env.allowedHosts],
      variables,
      secrets: secrets.sort(),
    };
    out.push({
      path: `${base}/environments/${slugifyPathSegment(env.name)}.${ext}`,
      kind: 'environment',
      format: input.format,
      content: serializeStructuredFile(payload, input.format),
    });
  }

  for (const spec of input.specs) {
    out.push({
      path: `${base}/specs/${slugifyPathSegment(spec.title)}.${spec.format}`,
      kind: 'spec',
      format: spec.format,
      content: spec.source.endsWith('\n') ? spec.source : `${spec.source}\n`,
    });
  }

  return out;
}

/** Triggers a browser text download for a single YAML/JSON file or exported repo bundle. */
export function downloadTextFile(fileName: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Bundles the full repository tree into a single portable JSON archive for local Git commit. */
export function exportRepositoryBundleJson(repo: GitRepository): string {
  const files: Record<string, string> = {};
  for (const path of Object.keys(repo.workingFiles).sort()) {
    files[path] = repo.workingFiles[path]!.content;
  }
  return canonicalJson({
    format: 'bhramastra-native-git-bundle',
    version: 1,
    name: repo.name,
    branch: repo.currentBranch,
    exportedAt: new Date().toISOString(),
    files,
  });
}

/** Validates remote configuration metadata before saving (never accepts tokens). */
export function buildRemoteConfig(input: {
  provider: GitRemoteConfig['provider'];
  remoteUrl: string;
  ownerOrOrg: string;
  project?: string;
  repository: string;
  defaultBranch: string;
  basePath: string;
  apiBaseUrl?: string;
  existing?: GitRemoteConfig | null;
}): GitRemoteConfig {
  const now = new Date().toISOString();
  return {
    provider: input.provider,
    remoteUrl: input.remoteUrl.trim(),
    ownerOrOrg: input.ownerOrOrg.trim(),
    ...(input.project?.trim() ? { project: input.project.trim() } : {}),
    repository: input.repository.trim(),
    defaultBranch: input.defaultBranch.trim() || 'main',
    basePath: (input.basePath.trim() || 'bhramastra-api').replace(/^\/+|\/+$/g, ''),
    ...(input.apiBaseUrl?.trim() ? { apiBaseUrl: input.apiBaseUrl.trim() } : {}),
    connectedAt: input.existing?.connectedAt ?? now,
    lastSyncedAt: input.existing?.lastSyncedAt ?? null,
  };
}
