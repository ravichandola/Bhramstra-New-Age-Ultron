import { COMPARISONS, ROW_ATTRIBUTES, TABLE_CHECK_TYPES, type Cmp, type ColumnRef, type RowRef, type TableCheck, type TableMatch, type TableSpec } from './types';
import { CHECK_LABELS } from './describe';
import { validateTableSpec } from './validate';

/** The form model for editing a table check. DOM-free: the side panel and the Admin Console both use it. */
export type CheckType = TableCheck['type'];
export type MatchOp = TableMatch['op'];

export const CHECK_TYPE_OPTIONS = TABLE_CHECK_TYPES.map((value) => ({ value, label: CHECK_LABELS[value] }));
export const CMP_OPTIONS: Array<{ value: Cmp; label: string }> = COMPARISONS.map((value) => ({
  value,
  label: { eq: 'is', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' }[value],
}));
export const QUANTIFIER_OPTIONS = [
  { value: 'every', label: 'Every row' },
  { value: 'some', label: 'Some row' },
  { value: 'none', label: 'No row' },
] as const;
export const MATCH_OPTIONS: Array<{ value: MatchOp; label: string }> = [
  { value: 'equals', label: 'equals' },
  { value: 'contains', label: 'contains' },
  { value: 'matches', label: 'matches the pattern' },
  { value: 'number', label: 'is a number that' },
  { value: 'empty', label: 'is empty' },
  { value: 'notEmpty', label: 'is not empty' },
];
export const DIRECTION_OPTIONS = [{ value: 'asc', label: 'Low to high' }, { value: 'desc', label: 'High to low' }] as const;
export const SORT_AS_OPTIONS = [{ value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }] as const;
export const ROW_ATTRIBUTE_OPTIONS = ROW_ATTRIBUTES.map((value) => ({ value, label: value }));

const columnAt = (columns: ColumnRef[], i: number): ColumnRef => columns[i] ?? columns[0] ?? { name: '' };

/** A new check of `type` with defaults that pass validation as soon as a column exists. */
export function blankCheck(type: CheckType, columns: ColumnRef[]): TableCheck {
  const first = columnAt(columns, 0);
  switch (type) {
    case 'rowCount': return { type, cmp: 'eq', value: 0 };
    case 'row': return { type, row: { by: 'cell', column: first, value: '' }, present: true };
    case 'cell': return { type, row: { by: 'cell', column: first, value: '' }, column: columnAt(columns, 1), match: { op: 'equals', value: '' } };
    case 'column': return { type, column: first, quantifier: 'every', match: { op: 'notEmpty' } };
    default: return { type: 'sorted', column: first, direction: 'asc', as: 'text' };
  }
}

/** A comparison of `op` that keeps what carries over (its value) from `from`. */
export function blankMatch(op: MatchOp, from?: TableMatch): TableMatch {
  const text = from && 'value' in from && typeof from.value === 'string' ? from.value : '';
  switch (op) {
    case 'equals': case 'contains': return { op, value: text };
    case 'matches': return { op, pattern: from?.op === 'matches' ? from.pattern : '' };
    case 'number': return { op, cmp: 'eq', value: 0 };
    default: return { op };
  }
}

/** A row reference of kind `by`, keyed on the first column when it is a cell. */
export function blankRow(by: RowRef['by'], columns: ColumnRef[]): RowRef {
  if (by === 'attr') return { by, attr: 'data-row-id', value: '' };
  if (by === 'index') return { by, value: 1 };
  return { by, column: columnAt(columns, 0), value: '' };
}

/**
 * Which rows a check sees on a table that shows only some of them. A row count is complete when the grid declares its
 * size (`aria-rowcount`); a column rule or a sort order only ever sees the rows that are rendered.
 */
export function scopeFor(spec: Pick<TableSpec, 'partial'> & { scope?: TableSpec['scope'] }, type: TableCheck['type']): TableSpec['scope'] {
  if (!spec.partial) return spec.scope ?? 'all';
  return type === 'column' || type === 'sorted' || !spec.partial.declaredRows ? 'rendered' : 'all';
}

/** The spec with its check replaced. A new check type starts from the blank one, so the shape is always valid. */
export function applyChange(spec: TableSpec, patch: Partial<TableCheck>): TableSpec {
  const next = patch.type && patch.type !== spec.check.type ? { ...blankCheck(patch.type, spec.columns), ...patch } : { ...spec.check, ...patch };
  const byIndex = (c: TableCheck) => 'row' in c && c.row.by === 'index';
  // A position-based row makes the check fragile; a table that was fragile for another reason (no header) stays so.
  const wasFragileForRow = byIndex(spec.check);
  const { fragile: was, ...rest } = spec;
  const fragile = byIndex(next as TableCheck) || (was && !wasFragileForRow);
  return { ...rest, scope: scopeFor(spec, (next as TableCheck).type), ...(fragile ? { fragile: true } : {}), check: next as TableCheck };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const named = (v: unknown) => isObj(v) && typeof v.name === 'string';
const rowOk = (r: unknown) => isObj(r) && (r.by === 'cell' ? named(r.column) : r.by === 'attr' || r.by === 'index');
const matchOk = (m: unknown) => isObj(m) && typeof m.op === 'string';

/**
 * Whether the form can be drawn for this spec at all: every part it reads is there. A spec that arrived by sync or
 * an old build may lack parts; the form then shows a note instead of throwing. An incomplete value is fine here (the
 * form shows what is missing); a missing part is not.
 */
export function isEditable(spec: unknown): spec is TableSpec {
  if (!isObj(spec) || !Array.isArray(spec.columns) || !spec.columns.every(named) || !isObj(spec.check)) return false;
  const c = spec.check;
  switch (c.type) {
    case 'rowCount': return typeof c.cmp === 'string' && typeof c.value === 'number';
    case 'row': return rowOk(c.row);
    case 'cell': return rowOk(c.row) && named(c.column) && matchOk(c.match);
    case 'column': return named(c.column) && typeof c.quantifier === 'string' && matchOk(c.match);
    case 'sorted': return named(c.column) && typeof c.direction === 'string' && typeof c.as === 'string';
    default: return false;
  }
}

/** What is wrong with the check, in plain words; empty when it can run. */
export const problems = (spec: TableSpec): string[] => validateTableSpec(spec);

const PERSONAL: RegExp[] = [
  /[^\s@]+@[^\s@]+\.[a-z]{2,}/i, // email
  /^\+?\(?\d{2,4}\)?(?:[\s.-]?\(?\d{2,5}\)?){2,4}$/, // phone number
  /\b(?:\d[ -]?){13,19}\b/, // card number
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/, // JWT
  /\b(?:sk|pk|ghp|gho|xox[bap]|AKIA)[-_]?[A-Za-z0-9_-]{16,}/, // API token
  /\b[A-Za-z0-9_-]{32,}\b/, // long opaque token
];

/** The value looks like an email, phone number, card number or token: shown with a warning, replaced on team upload. */
export function looksPersonal(value: string): boolean {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return false; // a date
  return v.length > 0 && PERSONAL.some((p) => p.test(v));
}

/** The values of the check a person typed, for the warning. */
export function typedValues(check: TableCheck): string[] {
  const rowValue = 'row' in check && check.row.by !== 'index' ? [String(check.row.value)] : [];
  const m = 'match' in check ? check.match : undefined;
  const matchValue = m && (m.op === 'equals' || m.op === 'contains') ? [m.value] : m?.op === 'matches' ? [m.pattern] : [];
  return [...rowValue, ...matchValue];
}
