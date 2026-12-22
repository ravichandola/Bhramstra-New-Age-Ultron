import { Badge, Card, EmptyState } from '@bhramastra/ui';
import type { GitDiffSummary, GitFileDiff } from '@bhramastra/api-contracts';
import { FileDiff } from 'lucide-react';
import { changeStatusBadge, fileKindBadge } from './gitBadges';

function FileDiffBlock({ file, onRestore }: { file: GitFileDiff; onRestore?: (path: string) => void }) {
  const status = changeStatusBadge(file.status);
  const kind = fileKindBadge(file.kind);

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg/50 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <code className="break-all font-[family-name:var(--font-mono)] text-[12.5px] font-medium text-text">
            {file.path}
          </code>
          <Badge tone={kind.tone}>{kind.label}</Badge>
          <Badge tone={status.tone}>{status.label}</Badge>
          <span className="font-[family-name:var(--font-mono)] text-[11.5px] text-success">
            +{file.additions}
          </span>
          <span className="font-[family-name:var(--font-mono)] text-[11.5px] text-danger">
            -{file.deletions}
          </span>
        </div>
        {onRestore && (
          <button
            type="button"
            onClick={() => onRestore(file.path)}
            className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-medium text-accent-text underline-offset-2 hover:underline"
          >
            Restore this file
          </button>
        )}
      </div>
      <div className="overflow-x-auto bg-bg/30 font-[family-name:var(--font-mono)] text-[12px] leading-[1.55]">
        {file.lines.length === 0 ? (
          <p className="m-0 px-4 py-3 text-[12.5px] text-muted">No line-level changes.</p>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {file.lines.map((line, index) => {
                const rowClass = line.type === 'added'
                  ? 'bg-success/10 text-text'
                  : line.type === 'removed'
                    ? 'bg-danger/10 text-text'
                    : 'text-muted';
                const marker = line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' ';
                const markerClass = line.type === 'added'
                  ? 'text-success'
                  : line.type === 'removed'
                    ? 'text-danger'
                    : 'text-muted/60';
                return (
                  <tr key={index} className={rowClass}>
                    <td className="w-10 select-none border-r border-line/50 px-2 text-right align-top text-[11px] text-muted/70">
                      {line.oldLine ?? ''}
                    </td>
                    <td className="w-10 select-none border-r border-line/50 px-2 text-right align-top text-[11px] text-muted/70">
                      {line.newLine ?? ''}
                    </td>
                    <td className={`w-5 select-none px-1.5 text-center align-top font-semibold ${markerClass}`}>
                      {marker}
                    </td>
                    <td className="whitespace-pre px-2 pr-4 align-top">{line.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {file.truncated && (
          <p className="m-0 border-t border-line px-4 py-2 text-[12px] text-muted">
            Diff truncated to stay responsive. Download the file to inspect every line.
          </p>
        )}
      </div>
    </Card>
  );
}

/** Shared unified line-by-line diff viewer for changes, branch comparisons, commits, and PRs. */
export function DiffView({
  diff,
  emptyTitle = 'No differences',
  emptyDetail = 'Both snapshots have identical files and content.',
  onRestoreFile,
}: {
  diff: GitDiffSummary;
  emptyTitle?: string;
  emptyDetail?: string;
  onRestoreFile?: (path: string) => void;
}) {
  if (diff.files.length === 0) {
    return (
      <EmptyState
        testId="native-git-diff-empty"
        icon={FileDiff}
        title={emptyTitle}
        hint={emptyDetail}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-muted">
        <span>
          Comparing <strong className="text-text">{diff.fromLabel}</strong> →{' '}
          <strong className="text-text">{diff.toLabel}</strong>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral">{diff.files.length} changed</Badge>
          {diff.added > 0 && <Badge tone="success">{diff.added} added</Badge>}
          {diff.modified > 0 && <Badge tone="warning">{diff.modified} modified</Badge>}
          {diff.deleted > 0 && <Badge tone="danger">{diff.deleted} deleted</Badge>}
          <span className="font-[family-name:var(--font-mono)] text-success">+{diff.totalAdditions}</span>
          <span className="font-[family-name:var(--font-mono)] text-danger">-{diff.totalDeletions}</span>
        </div>
      </div>
      {diff.files.map((file) => (
        <FileDiffBlock key={file.path} file={file} onRestore={onRestoreFile} />
      ))}
    </div>
  );
}
