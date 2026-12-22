import { Badge, Button, Card, EmptyState, Field, Note, ThemedSelect } from '@bhramastra/ui';
import type {
  GitDiffSummary,
  GitFileFormat,
  GitFileKind,
  GitRepository,
  GitSecretFinding,
} from '@bhramastra/api-contracts';
import {
  commitChanges,
  deleteWorkingFile,
  discardWorkingChanges,
  scanFileForSecrets,
  upsertWorkingFile,
} from '@bhramastra/api-core';
import {
  Download,
  FilePlus2,
  GitCommitHorizontal,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  convertFileFormat,
  downloadTextFile,
  exportRepositoryBundleJson,
  parseStructuredFile,
} from '../../domain/nativeGit';
import { useFeedback } from '../../shared/feedback';
import { H2, H3, LinkButton } from '../../shared/layout';
import { changeStatusBadge, fileKindBadge } from './gitBadges';

interface NewFileDraft {
  path: string;
  kind: GitFileKind;
  format: GitFileFormat;
}

const DEFAULT_TEMPLATE: Record<GitFileKind, { json: string; yaml: string }> = {
  request: {
    yaml: [
      'name: New API Request',
      'collection: General',
      'method: GET',
      'url: "{{baseUrl}}/api/v1/health"',
      'headers:',
      '  - key: Accept',
      '    value: application/json',
      'assertions:',
      '  - type: status',
      '    expected: 200',
      '',
    ].join('\n'),
    json: `${JSON.stringify({
      name: 'New API Request',
      collection: 'General',
      method: 'GET',
      url: '{{baseUrl}}/api/v1/health',
      headers: [{ key: 'Accept', value: 'application/json' }],
      assertions: [{ type: 'status', expected: 200 }],
    }, null, 2)}\n`,
  },
  collection: {
    yaml: 'name: New Collection\ndescription: API collection metadata\n',
    json: `${JSON.stringify({ name: 'New Collection', description: 'API collection metadata' }, null, 2)}\n`,
  },
  suite: {
    yaml: 'name: New Suite\napprovedRevision: 1\nsteps: []\n',
    json: `${JSON.stringify({ name: 'New Suite', approvedRevision: 1, steps: [] }, null, 2)}\n`,
  },
  environment: {
    yaml: 'name: Development\nkind: development\nallowedHosts:\n  - api.dev.example.com\nvariables:\n  baseUrl: https://api.dev.example.com\nsecrets: []\n',
    json: `${JSON.stringify({
      name: 'Development',
      kind: 'development',
      allowedHosts: ['api.dev.example.com'],
      variables: { baseUrl: 'https://api.dev.example.com' },
      secrets: [],
    }, null, 2)}\n`,
  },
  spec: {
    yaml: 'openapi: 3.1.0\ninfo:\n  title: API Spec\n  version: 1.0.0\npaths: {}\n',
    json: `${JSON.stringify({ openapi: '3.1.0', info: { title: 'API Spec', version: '1.0.0' }, paths: {} }, null, 2)}\n`,
  },
  config: {
    yaml: 'version: 1\ndefaultFormat: yaml\nsecurity:\n  blockHardcodedSecrets: true\n',
    json: `${JSON.stringify({ version: 1, defaultFormat: 'yaml', security: { blockHardcodedSecrets: true } }, null, 2)}\n`,
  },
};

export function GitChangesTab({
  repo,
  diff,
  authorName,
  authorEmail,
  syncing,
  onRepoChange,
  onSyncFromWorkspace,
  onCreateBranchShortcut,
}: {
  repo: GitRepository;
  diff: GitDiffSummary;
  authorName: string;
  authorEmail: string;
  syncing: boolean;
  onRepoChange: (next: GitRepository, notice?: string) => Promise<void>;
  onSyncFromWorkspace: (format: GitFileFormat) => Promise<void>;
  onCreateBranchShortcut: () => void;
}) {
  const { toast, confirm } = useFeedback();
  const filePaths = useMemo(() => Object.keys(repo.workingFiles).sort(), [repo.workingFiles]);
  const [selectedPath, setSelectedPath] = useState<string | null>(filePaths[0] ?? null);
  const [draftContent, setDraftContent] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [commitFindings, setCommitFindings] = useState<GitSecretFinding[]>([]);
  const [syncFormat, setSyncFormat] = useState<GitFileFormat>('yaml');
  const [creating, setCreating] = useState(false);
  const [newFile, setNewFile] = useState<NewFileDraft>({
    path: 'bhramastra-api/requests/auth/logout.yaml',
    kind: 'request',
    format: 'yaml',
  });

  useEffect(() => {
    if (!selectedPath && filePaths.length > 0) {
      setSelectedPath(filePaths[0]!);
    } else if (selectedPath && !repo.workingFiles[selectedPath]) {
      setSelectedPath(filePaths[0] ?? null);
    }
  }, [selectedPath, filePaths, repo.workingFiles]);

  const activeFile = selectedPath ? repo.workingFiles[selectedPath] : undefined;

  useEffect(() => {
    setDraftContent(activeFile?.content ?? '');
  }, [activeFile?.path, activeFile?.content]);

  const statusByPath = useMemo(() => {
    const map = new Map<string, 'added' | 'modified' | 'deleted'>();
    for (const f of diff.files) {
      if (f.status === 'added' || f.status === 'modified' || f.status === 'deleted') {
        map.set(f.path, f.status);
      }
    }
    return map;
  }, [diff.files]);

  const draftDirty = Boolean(activeFile && draftContent !== activeFile.content);

  const liveSecrets = useMemo(() => {
    if (!activeFile) return [];
    return scanFileForSecrets(activeFile.path, draftContent, activeFile.format);
  }, [activeFile, draftContent]);

  const liveSyntaxError = useMemo(() => {
    if (!activeFile) return null;
    const parsed = parseStructuredFile(draftContent, activeFile.format);
    return parsed.ok ? null : parsed.error;
  }, [activeFile, draftContent]);

  const handleSaveFile = async () => {
    if (!activeFile) return;
    const res = upsertWorkingFile(repo, {
      path: activeFile.path,
      kind: activeFile.kind,
      format: activeFile.format,
      content: draftContent,
    });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setCommitFindings([]);
    await onRepoChange(res.repo, `Saved ${activeFile.path}`);
  };

  const handleConvertFormat = async () => {
    if (!activeFile) return;
    const target: GitFileFormat = activeFile.format === 'yaml' ? 'json' : 'yaml';
    const converted = convertFileFormat({ ...activeFile, content: draftContent }, target);
    if (!converted.ok) {
      toast(`Cannot convert to ${target.toUpperCase()}: ${converted.error}`, 'error');
      return;
    }
    let nextRepo = repo;
    if (converted.path !== activeFile.path) {
      const removed = deleteWorkingFile(nextRepo, activeFile.path);
      if (!removed.ok) {
        toast(removed.error, 'error');
        return;
      }
      nextRepo = removed.repo;
    }
    const added = upsertWorkingFile(nextRepo, {
      path: converted.path,
      kind: activeFile.kind,
      format: converted.format,
      content: converted.content,
    });
    if (!added.ok) {
      toast(added.error, 'error');
      return;
    }
    setSelectedPath(converted.path);
    await onRepoChange(added.repo, `Converted to ${target.toUpperCase()}: ${converted.path}`);
  };

  const handleDeleteFile = async (path: string) => {
    const ok = await confirm({
      title: `Delete ${path}?`,
      text: 'The file will be removed from the working tree and staged as deleted on your next commit.',
      confirm: 'Delete file',
      kind: 'danger',
    });
    if (!ok) return;
    const res = deleteWorkingFile(repo, path);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    await onRepoChange(res.repo, `Removed ${path} (commit to record deletion)`);
  };

  const handleCreateFile = async () => {
    const template = DEFAULT_TEMPLATE[newFile.kind][newFile.format];
    const res = upsertWorkingFile(repo, {
      path: newFile.path,
      kind: newFile.kind,
      format: newFile.format,
      content: template,
    });
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setCreating(false);
    setSelectedPath(newFile.path.trim());
    await onRepoChange(res.repo, `Created ${newFile.path.trim()}`);
  };

  const handleDiscardAll = async () => {
    const ok = await confirm({
      title: 'Discard all uncommitted changes?',
      text: `This restores the working tree to HEAD (${repo.currentBranch}).`,
      confirm: 'Discard changes',
      kind: 'danger',
    });
    if (!ok) return;
    const res = discardWorkingChanges(repo);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setCommitFindings([]);
    await onRepoChange(res.repo, 'Discarded uncommitted changes');
  };

  const handleCommit = async () => {
    let workingRepo = repo;
    // Save unsaved editor buffer automatically before committing so user edits aren't missed.
    if (activeFile && draftDirty) {
      const saved = upsertWorkingFile(workingRepo, {
        path: activeFile.path,
        kind: activeFile.kind,
        format: activeFile.format,
        content: draftContent,
      });
      if (!saved.ok) {
        toast(saved.error, 'error');
        return;
      }
      workingRepo = saved.repo;
    }
    const res = commitChanges(workingRepo, {
      message: commitMessage,
      authorName,
      authorEmail,
    });
    if (!res.ok) {
      setCommitFindings(res.findings ?? []);
      toast(res.error, 'error');
      return;
    }
    setCommitFindings([]);
    setCommitMessage('');
    await onRepoChange(res.repo, `Committed ${res.commit.shortSha} on ${repo.currentBranch}`);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Commit & Sync bar */}
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={H2}>Commit changes</h2>
            <Badge tone={diff.files.length > 0 ? 'warning' : 'success'}>
              {diff.files.length > 0 ? `${diff.files.length} uncommitted` : 'Working tree clean'}
            </Badge>
            <Badge tone="neutral">{repo.currentBranch}</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ThemedSelect
              id="git-sync-format"
              ariaLabel="Workspace sync file format"
              compact
              value={syncFormat}
              onChange={(v) => setSyncFormat(v as GitFileFormat)}
              options={[
                { value: 'yaml', label: 'YAML (.yaml)' },
                { value: 'json', label: 'JSON (.json)' },
              ]}
            />
            <Button
              variant="ghost"
              disabled={syncing}
              onClick={() => void onSyncFromWorkspace(syncFormat)}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {syncing ? 'Syncing…' : 'Sync workspace'}
            </Button>
            <Button
              variant="ghost"
              onClick={() => downloadTextFile(
                `${repo.name}-${repo.currentBranch.replace(/\//g, '-')}.json`,
                exportRepositoryBundleJson(repo),
                'application/json',
              )}
            >
              <Download size={14} aria-hidden="true" />
              Export bundle
            </Button>
          </div>
        </div>

        {repo.branches.find((b) => b.name === repo.currentBranch)?.isProtected && (
          <Note>
            You are on protected branch <strong>{repo.currentBranch}</strong>. For team review workflows,{' '}
            <LinkButton onClick={onCreateBranchShortcut}>create a feature branch</LinkButton> and open a Pull Request.
          </Note>
        )}

        {commitFindings.length > 0 && (
          <div role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-[12.5px] text-danger">
            <strong className="flex items-center gap-1.5">
              <ShieldAlert size={14} aria-hidden="true" />
              Commit blocked by secret scanner
            </strong>
            <ul className="m-0 mt-1 list-disc pl-5">
              {commitFindings.map((f, i) => (
                <li key={`${f.path}-${i}`}>
                  <code>{f.path}</code>
                  {f.line ? ` (line ${f.line})` : ''} — {f.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2.5">
          <div className="min-w-[240px] flex-1">
            <Field label="Commit message" id="git-commit-message">
              <input
                id="git-commit-message"
                type="text"
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder="e.g. Update Login API assertions for role check"
                className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none focus:border-accent"
              />
            </Field>
          </div>
          {diff.files.length > 0 && (
            <Button variant="ghost" onClick={() => void handleDiscardAll()}>
              <RotateCcw size={14} aria-hidden="true" />
              Discard all
            </Button>
          )}
          <Button
            variant="primary"
            disabled={(diff.files.length === 0 && !draftDirty) || !commitMessage.trim()}
            onClick={() => void handleCommit()}
          >
            <GitCommitHorizontal size={14} aria-hidden="true" />
            Commit to {repo.currentBranch}
          </Button>
        </div>
      </Card>

      {/* File explorer + editor */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[300px_1fr]">
        <Card className="flex flex-col gap-3 p-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <h3 className={H3}>Files ({filePaths.length})</h3>
            <Button variant="ghost" onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
              <FilePlus2 size={14} aria-hidden="true" />
              {creating ? 'Close' : 'New file'}
            </Button>
          </div>

          {creating && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-bg/60 p-3">
              <Field label="Repository path" id="git-new-file-path">
                <input
                  id="git-new-file-path"
                  type="text"
                  value={newFile.path}
                  onChange={(e) => setNewFile((d) => ({ ...d, path: e.target.value }))}
                  className="w-full rounded-md border border-line bg-card px-2.5 py-1.5 font-[family-name:var(--font-mono)] text-[12px] text-text outline-none focus:border-accent"
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <ThemedSelect
                  id="git-new-file-kind"
                  ariaLabel="File kind"
                  compact
                  value={newFile.kind}
                  onChange={(v) => setNewFile((d) => ({ ...d, kind: v as GitFileKind }))}
                  options={[
                    { value: 'request', label: 'Request' },
                    { value: 'suite', label: 'Suite' },
                    { value: 'environment', label: 'Environment' },
                    { value: 'spec', label: 'Spec' },
                    { value: 'collection', label: 'Collection' },
                    { value: 'config', label: 'Config' },
                  ]}
                />
                <ThemedSelect
                  id="git-new-file-format"
                  ariaLabel="File format"
                  compact
                  value={newFile.format}
                  onChange={(v) => {
                    const fmt = v as GitFileFormat;
                    setNewFile((d) => ({
                      ...d,
                      format: fmt,
                      path: d.path.replace(/\.(ya?ml|json)$/i, `.${fmt}`),
                    }));
                  }}
                  options={[
                    { value: 'yaml', label: 'YAML' },
                    { value: 'json', label: 'JSON' },
                  ]}
                />
              </div>
              <Button variant="primary" onClick={() => void handleCreateFile()}>Create file</Button>
            </div>
          )}

          {filePaths.length === 0 ? (
            <p className="m-0 px-2 py-4 text-[12.5px] text-muted">No files in the working tree yet.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {filePaths.map((path) => {
                const file = repo.workingFiles[path]!;
                const change = statusByPath.get(path);
                const selected = path === selectedPath;
                const badge = change ? changeStatusBadge(change) : null;
                return (
                  <li key={path}>
                    <button
                      type="button"
                      onClick={() => setSelectedPath(path)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[12px] ${
                        selected
                          ? 'border-accent/60 bg-accent/10 text-text'
                          : 'border-transparent bg-transparent text-muted hover:bg-bg/70 hover:text-text'
                      }`}
                    >
                      <span className="min-w-0 truncate font-[family-name:var(--font-mono)]" title={path}>
                        {path.replace(/^bhramastra-api\//, '')}
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {badge && <Badge tone={badge.tone}>{badge.label[0]}</Badge>}
                        <Badge tone="neutral">{file.format.toUpperCase()}</Badge>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {diff.files.some((f) => f.status === 'deleted') && (
            <div className="border-t border-line pt-2">
              <p className="m-0 mb-1 px-1 text-[11.5px] font-medium text-muted">Deleted (pending commit)</p>
              {diff.files
                .filter((f) => f.status === 'deleted')
                .map((f) => (
                  <div key={f.path} className="flex items-center justify-between gap-2 px-2 py-1 text-[12px]">
                    <span className="truncate font-[family-name:var(--font-mono)] text-danger line-through">
                      {f.path.replace(/^bhramastra-api\//, '')}
                    </span>
                    <LinkButton
                      onClick={async () => {
                        const res = discardWorkingChanges(repo, f.path);
                        if (res.ok) await onRepoChange(res.repo, `Restored ${f.path}`);
                      }}
                    >
                      Restore
                    </LinkButton>
                  </div>
                ))}
            </div>
          )}
        </Card>

        <Card className="flex min-w-0 flex-col gap-3 p-4">
          {!activeFile ? (
            <EmptyState
              testId="native-git-editor-empty"
              icon={FilePlus2}
              title="Select a file to inspect or edit"
              hint="Choose any API request, suite, environment, or OpenAPI spec from the tree."
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <code className="break-all font-[family-name:var(--font-mono)] text-[13px] font-semibold text-text">
                    {activeFile.path}
                  </code>
                  <Badge tone={fileKindBadge(activeFile.kind).tone}>
                    {fileKindBadge(activeFile.kind).label}
                  </Badge>
                  <Badge tone="neutral">{activeFile.format.toUpperCase()}</Badge>
                  {draftDirty && <Badge tone="warning">Unsaved</Badge>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" onClick={() => void handleConvertFormat()}>
                    Convert to {activeFile.format === 'yaml' ? 'JSON' : 'YAML'}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => downloadTextFile(
                      activeFile.path.split('/').pop() ?? 'file.yaml',
                      draftContent,
                      activeFile.format === 'json' ? 'application/json' : 'text/yaml',
                    )}
                  >
                    <Download size={14} aria-hidden="true" />
                    Download
                  </Button>
                  <Button
                    variant="danger"
                    aria-label={`Delete ${activeFile.path}`}
                    onClick={() => void handleDeleteFile(activeFile.path)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </div>
              </div>

              {liveSecrets.length > 0 && (
                <Note tone="error" live="polite">
                  Potential secret detected in <strong>{liveSecrets[0]!.key}</strong>
                  {liveSecrets[0]!.line ? ` (line ${liveSecrets[0]!.line})` : ''}: {liveSecrets[0]!.reason}
                </Note>
              )}
              {liveSyntaxError && (
                <Note tone="error" live="polite">
                  {activeFile.format.toUpperCase()} syntax error: {liveSyntaxError}
                </Note>
              )}

              <textarea
                aria-label={`Editor for ${activeFile.path}`}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                spellCheck={false}
                rows={18}
                className="w-full resize-y rounded-lg border border-line bg-bg/60 p-3 font-[family-name:var(--font-mono)] text-[12.5px] leading-[1.6] text-text outline-none focus:border-accent"
              />

              <div className="flex flex-wrap items-center justify-end gap-2">
                {draftDirty && (
                  <Button variant="ghost" onClick={() => setDraftContent(activeFile.content)}>
                    Reset buffer
                  </Button>
                )}
                {statusByPath.has(activeFile.path) && (
                  <Button
                    variant="ghost"
                    onClick={async () => {
                      const res = discardWorkingChanges(repo, activeFile.path);
                      if (res.ok) await onRepoChange(res.repo, `Reverted ${activeFile.path} to HEAD`);
                    }}
                  >
                    Revert to HEAD
                  </Button>
                )}
                <Button disabled={!draftDirty} onClick={() => void handleSaveFile()}>
                  Save file
                </Button>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
