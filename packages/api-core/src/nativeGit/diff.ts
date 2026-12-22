import {
  NATIVE_GIT_LIMITS,
  type GitDiffLine,
  type GitDiffSummary,
  type GitFileDiff,
  type GitFileFormat,
  type GitFileKind,
} from '@bhramastra/api-contracts';

export interface DiffableFile {
  path: string;
  content: string;
  format: GitFileFormat;
  kind: GitFileKind;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Pure LCS-based unified line diff bounded by `NATIVE_GIT_LIMITS.maxDiffLines`.
 * Falls back cleanly to a prefix/suffix diff when inputs are very large so the UI stays responsive.
 */
export function computeLineDiff(beforeText: string, afterText: string): {
  lines: GitDiffLine[];
  additions: number;
  deletions: number;
  truncated: boolean;
} {
  const before = splitLines(beforeText);
  const after = splitLines(afterText);

  if (beforeText === afterText) {
    return { lines: [], additions: 0, deletions: 0, truncated: false };
  }

  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start++;
  }
  let endBefore = before.length - 1;
  let endAfter = after.length - 1;
  while (endBefore >= start && endAfter >= start && before[endBefore] === after[endAfter]) {
    endBefore--;
    endAfter--;
  }

  const midBefore = before.slice(start, endBefore + 1);
  const midAfter = after.slice(start, endAfter + 1);

  const raw: GitDiffLine[] = [];

  // Keep up to 3 lines of leading context
  const leadingContextStart = Math.max(0, start - 3);
  for (let i = leadingContextStart; i < start; i++) {
    raw.push({ type: 'context', oldLine: i + 1, newLine: i + 1, text: before[i]! });
  }

  const maxMatrixCells = 160_000;
  if (midBefore.length * midAfter.length <= maxMatrixCells) {
    const m = midBefore.length;
    const n = midAfter.length;
    const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      const row = dp[i]!;
      const next = dp[i + 1]!;
      for (let j = n - 1; j >= 0; j--) {
        if (midBefore[i] === midAfter[j]) row[j] = next[j + 1]! + 1;
        else row[j] = next[j]! >= row[j + 1]! ? next[j]! : row[j + 1]!;
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midBefore[i] === midAfter[j]) {
        raw.push({ type: 'context', oldLine: start + i + 1, newLine: start + j + 1, text: midBefore[i]! });
        i++;
        j++;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        raw.push({ type: 'removed', oldLine: start + i + 1, newLine: null, text: midBefore[i]! });
        i++;
      } else {
        raw.push({ type: 'added', oldLine: null, newLine: start + j + 1, text: midAfter[j]! });
        j++;
      }
    }
    while (i < m) {
      raw.push({ type: 'removed', oldLine: start + i + 1, newLine: null, text: midBefore[i]! });
      i++;
    }
    while (j < n) {
      raw.push({ type: 'added', oldLine: null, newLine: start + j + 1, text: midAfter[j]! });
      j++;
    }
  } else {
    for (let i = 0; i < midBefore.length; i++) {
      raw.push({ type: 'removed', oldLine: start + i + 1, newLine: null, text: midBefore[i]! });
    }
    for (let j = 0; j < midAfter.length; j++) {
      raw.push({ type: 'added', oldLine: null, newLine: start + j + 1, text: midAfter[j]! });
    }
  }

  // Keep up to 3 lines of trailing context
  const trailingCount = Math.min(3, before.length - (endBefore + 1));
  for (let k = 0; k < trailingCount; k++) {
    raw.push({
      type: 'context',
      oldLine: endBefore + 2 + k,
      newLine: endAfter + 2 + k,
      text: before[endBefore + 1 + k]!,
    });
  }

  let additions = 0;
  let deletions = 0;
  for (const line of raw) {
    if (line.type === 'added') additions++;
    else if (line.type === 'removed') deletions++;
  }

  const truncated = raw.length > NATIVE_GIT_LIMITS.maxDiffLines;
  return {
    lines: truncated ? raw.slice(0, NATIVE_GIT_LIMITS.maxDiffLines) : raw,
    additions,
    deletions,
    truncated,
  };
}

/** Compares two file trees and returns deterministic per-file diffs plus totals. */
export function compareFileTrees(
  before: Record<string, DiffableFile>,
  after: Record<string, DiffableFile>,
  fromLabel: string,
  toLabel: string,
): GitDiffSummary {
  const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const files: GitFileDiff[] = [];
  let added = 0;
  let modified = 0;
  let deleted = 0;
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const path of paths) {
    const prev = before[path];
    const next = after[path];
    if (!prev && next) {
      const diff = computeLineDiff('', next.content);
      added++;
      totalAdditions += diff.additions;
      files.push({
        path,
        status: 'added',
        format: next.format,
        kind: next.kind,
        additions: diff.additions,
        deletions: 0,
        lines: diff.lines,
        truncated: diff.truncated,
      });
    } else if (prev && !next) {
      const diff = computeLineDiff(prev.content, '');
      deleted++;
      totalDeletions += diff.deletions;
      files.push({
        path,
        status: 'deleted',
        format: prev.format,
        kind: prev.kind,
        additions: 0,
        deletions: diff.deletions,
        lines: diff.lines,
        truncated: diff.truncated,
      });
    } else if (prev && next && prev.content !== next.content) {
      const diff = computeLineDiff(prev.content, next.content);
      modified++;
      totalAdditions += diff.additions;
      totalDeletions += diff.deletions;
      files.push({
        path,
        status: 'modified',
        format: next.format,
        kind: next.kind,
        additions: diff.additions,
        deletions: diff.deletions,
        lines: diff.lines,
        truncated: diff.truncated,
      });
    }
  }

  return {
    fromLabel,
    toLabel,
    added,
    modified,
    deleted,
    totalAdditions,
    totalDeletions,
    files,
  };
}
