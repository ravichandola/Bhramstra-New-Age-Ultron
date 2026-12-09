import type { CheckpointKind } from '../types/session';

export const CHECKPOINT_KIND_LABELS: Record<CheckpointKind, string> = {
  visible: 'Visible',
  hidden: 'Hidden',
  enabled: 'Enabled',
  text_equals: 'Text equals',
  text_contains: 'Text contains',
  url_matches: 'URL matches',
  count: 'Item count',
};

export const CHECKPOINT_KINDS = Object.keys(CHECKPOINT_KIND_LABELS) as CheckpointKind[];

/** Kinds that compare against a typed expected value. */
export const kindNeedsValue = (kind: CheckpointKind): boolean =>
  kind === 'text_equals' || kind === 'text_contains' || kind === 'url_matches' || kind === 'count';
