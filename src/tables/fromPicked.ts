import type { PickedTable } from '../types/session';
import { looksPersonal, scopeFor } from './form';
import type { TableModel } from './runtime';
import { suggestKeyColumn } from './suggest';
import type { ColumnRef, TableSpec } from './types';

const clean = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();

/** The picked table's samples as the model `suggestKeyColumn` reads. Row attributes are not sampled. */
function modelOf(picked: PickedTable): TableModel {
  return {
    columns: picked.columns.map((c) => ({ name: c.name, ...(c.key ? { key: c.key } : {}) })),
    rows: picked.samples.map((cells) => ({ cells, attrs: {} })),
    headerless: picked.columns.every((c) => !c.name),
    partial: false,
    truncated: false,
    pending: false,
  };
}

/**
 * The table has no test id, id or label the locator could use, so the plan holds only a position in the page. Such a
 * table is found by its columns instead (see `TableSpec.locate`). Only tables the reader finds by role or tag, and that
 * have a named column to look for.
 */
function findsByColumns(picked: PickedTable, columns: ColumnRef[]): boolean {
  if (picked.source !== 'native' && picked.source !== 'aria') return false;
  if (!columns.some((c) => c.name.trim() || c.key)) return false;
  const plan = picked.locator;
  if (!plan) return true;
  const chosen = plan.candidates.find((c) => c.id === plan.selectedId);
  return !chosen || chosen.fragile || chosen.matchCount !== 1;
}

/**
 * The check a tester most likely wants from a picked table, ready to edit. A clicked cell becomes "this cell in the
 * row with this key shows this value" (a personal-looking value starts as "is not empty", so it is never copied);
 * no clicked cell becomes a row count. The sample values are read here and are not kept in the spec.
 */
export function specFromPicked(picked: PickedTable): TableSpec {
  const columns: ColumnRef[] = picked.columns.map((c, index) => ({ ...c, index: c.index ?? index }));
  const partial = picked.partial.virtualized || picked.partial.paginated;
  const partialInfo = partial ? { partial: { declaredRows: picked.partial.ariaRowCount !== undefined } } : {};
  const scope: TableSpec['scope'] = scopeFor({ ...partialInfo }, 'rowCount');
  const base = {
    version: 1 as const,
    source: picked.source,
    ...(picked.layout ? { layout: picked.layout } : {}),
    columns,
    ...(picked.locale ? { locale: picked.locale } : {}),
    scope,
    ...partialInfo,
    ...(findsByColumns(picked, columns)
      ? { locate: 'columns' as const, ...(picked.sameColumns ? { locateNth: picked.sameColumns.nth } : {}) }
      : {}),
  };
  const headerless = columns.every((c) => !c.name);
  const clicked = picked.clicked;
  const sampleRow = clicked ? picked.samples[clicked.row] : undefined;
  const cellColumn = clicked ? columns[clicked.col] : undefined;
  if (!clicked || !sampleRow || !cellColumn) {
    return { ...base, ...(headerless ? { fragile: true } : {}), check: { type: 'rowCount', cmp: 'eq', value: picked.samples.length } };
  }

  const key = suggestKeyColumn(modelOf(picked));
  // A row keyed on the very cell that is checked would say nothing: keep the clicked cell as the one checked and
  // let the form show the key; the tester picks another key column in the form when this happens.
  const cellValue = clean(sampleRow[clicked.col]);
  const match = !cellValue ? { op: 'empty' as const } : looksPersonal(cellValue) ? { op: 'notEmpty' as const } : { op: 'equals' as const, value: cellValue };
  let row: Extract<TableSpec['check'], { type: 'cell' }>['row'];
  let fragile = headerless;
  if (key.by === 'column') {
    row = { by: 'cell', column: key.column, value: clean(sampleRow[key.index]) };
  } else if (key.by === 'attr') {
    row = { by: 'attr', attr: key.attr, value: '' };
  } else {
    row = { by: 'index', value: clicked.row + 1 };
    fragile = true;
  }
  return { ...base, ...(fragile ? { fragile: true } : {}), check: { type: 'cell', row, column: cellColumn, match } };
}
