import type { BadgeTone } from '@bhramastra/ui';
import type {
  GitChangeStatus,
  GitFileKind,
  GitPipelineStepStatus,
  GitPullRequestStatus,
  GitReviewDecision,
} from '@bhramastra/api-contracts';

export function fileKindBadge(kind: GitFileKind): { label: string; tone: BadgeTone } {
  switch (kind) {
    case 'request':
      return { label: 'Request', tone: 'accent' };
    case 'collection':
      return { label: 'Collection', tone: 'neutral' };
    case 'spec':
      return { label: 'Spec', tone: 'success' };
    case 'suite':
      return { label: 'Suite', tone: 'warning' };
    case 'environment':
      return { label: 'Env', tone: 'neutral' };
    case 'config':
      return { label: 'Config', tone: 'neutral' };
  }
}

export function changeStatusBadge(status: GitChangeStatus): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'added':
      return { label: 'Added', tone: 'success' };
    case 'modified':
      return { label: 'Modified', tone: 'warning' };
    case 'deleted':
      return { label: 'Deleted', tone: 'danger' };
    case 'unchanged':
      return { label: 'Clean', tone: 'neutral' };
  }
}

export function prStatusBadge(status: GitPullRequestStatus): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'open':
      return { label: 'Open', tone: 'accent' };
    case 'approved':
      return { label: 'Approved', tone: 'success' };
    case 'changes_requested':
      return { label: 'Changes requested', tone: 'warning' };
    case 'merged':
      return { label: 'Merged', tone: 'success' };
    case 'closed':
      return { label: 'Closed', tone: 'neutral' };
  }
}

export function reviewDecisionLabel(decision: GitReviewDecision): { label: string; tone: BadgeTone } {
  switch (decision) {
    case 'approve':
      return { label: 'Approved', tone: 'success' };
    case 'request_changes':
      return { label: 'Requested changes', tone: 'warning' };
    case 'comment':
      return { label: 'Commented', tone: 'neutral' };
  }
}

export function pipelineStatusBadge(status: GitPipelineStepStatus): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'passed':
      return { label: 'Passed', tone: 'success' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    case 'skipped':
      return { label: 'Skipped', tone: 'neutral' };
  }
}

export function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
