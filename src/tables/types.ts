/**
 * Table and grid checks: what the tester asked about a table, kept as data. DOM-free, so the panel, the console,
 * the companion and the generated specs can all use it (docs/plans/2026-12-18-table-data-checks.md).
 */

export interface ColumnRef {
  /** The header text when the check was recorded. */
  name: string;
  /** A stable key the table itself gives the column (`col-id`, `data-field`, `mat-column-x`). */
  key?: string;
  /** Position when recorded. A hint only: columns are matched by key, then by name. */
  index?: number;
}

export type RowRef =
  | { by: 'cell'; column: ColumnRef; value: string }
  | { by: 'attr'; attr: 'data-row-id' | 'row-id' | 'data-row-key' | 'data-id'; value: string }
  /** Last resort, flagged fragile: a row's position moves when the data does. */
  | { by: 'index'; value: number };

export type Cmp = 'eq' | 'gt' | 'gte' | 'lt' | 'lte';

export type TableMatch =
  | { op: 'equals' | 'contains'; value: string; ignoreCase?: boolean }
  | { op: 'matches'; pattern: string; ignoreCase?: boolean }
  | { op: 'number'; cmp: Cmp; value: number }
  | { op: 'empty' | 'notEmpty' };

export type TableCheck =
  | { type: 'rowCount'; cmp: Cmp; value: number }
  | { type: 'row'; row: RowRef; present: boolean }
  | { type: 'cell'; row: RowRef; column: ColumnRef; match: TableMatch }
  | { type: 'column'; column: ColumnRef; quantifier: 'every' | 'some' | 'none'; match: TableMatch }
  | { type: 'sorted'; column: ColumnRef; direction: 'asc' | 'desc'; as: 'text' | 'number' | 'date' };

export type TableSource = 'native' | 'aria' | 'structural' | 'manual';

export interface TableSpec {
  version: 1;
  source: TableSource;
  /** Structural and manual tables: where rows and cells are, relative to the table root, so replay never guesses. */
  layout?: { rowSelector: string; cellSelector: string; headerSelector?: string; chunk?: number };
  /** Header names and keys when recorded. No cell data. */
  columns: ColumnRef[];
  /** Used to read numbers and sort text the way the page showed them. */
  locale?: string;
  /** `rendered`: only the rows on the page are seen (virtualised or paginated grids). */
  scope: 'all' | 'rendered';
  /** When picked, the table showed only part of its rows (virtualised or paginated). Lets the scope follow the check type. */
  partial?: { declaredRows: boolean };
  /**
   * `columns`: the table is the one on the page whose header has the recorded columns, not the one at a recorded
   * position. Set when the page gives the table no test id, id or label to find it by. The run is then given a
   * search root (the page body) instead of the table.
   */
  locate?: 'columns';
  /** With `locate`: when several tables on the page have the columns, which of them (1 is the first in the page). */
  locateNth?: number;
  /** The row is found by position, or the table has no header. */
  fragile?: boolean;
  check: TableCheck;
}

export const TABLE_CHECK_TYPES = ['rowCount', 'row', 'cell', 'column', 'sorted'] as const;
export const COMPARISONS: readonly Cmp[] = ['eq', 'gt', 'gte', 'lt', 'lte'];
export const ROW_ATTRIBUTES = ['data-row-id', 'row-id', 'data-row-key', 'data-id'] as const;
export const TABLE_SPEC_MAX_JSON = 20_000;
