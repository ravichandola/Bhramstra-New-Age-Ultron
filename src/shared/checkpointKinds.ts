import type { CheckpointKind } from '../types/session';

export const CHECKPOINT_KIND_LABELS: Record<CheckpointKind, string> = {
  visible: 'Visible',
  hidden: 'Hidden',
  enabled: 'Enabled',
  text_equals: 'Text equals',
  text_contains: 'Text contains',
  url_matches: 'URL matches',
  count: 'Item count',
  table: 'Table check',
  pdf: 'PDF check',
};

export const CHECKPOINT_KINDS = Object.keys(CHECKPOINT_KIND_LABELS) as CheckpointKind[];

/** The kinds that look at one element. Table and PDF checks have their own editors, so these fill the generic kind lists. */
export const ELEMENT_CHECKPOINT_KINDS = CHECKPOINT_KINDS.filter((k) => k !== 'table' && k !== 'pdf');

/** What a kind list offers for a step that now has `current`: the element kinds, and `table` or `pdf` only when it is the current one. */
export const selectableKinds = (current: CheckpointKind | null | undefined): CheckpointKind[] =>
  current === 'table' || current === 'pdf' ? [...ELEMENT_CHECKPOINT_KINDS, current] : ELEMENT_CHECKPOINT_KINDS;

/** Kinds that compare against a typed expected value. */
export const kindNeedsValue = (kind: CheckpointKind): boolean =>
  kind === 'text_equals' || kind === 'text_contains' || kind === 'url_matches' || kind === 'count';
