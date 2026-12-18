import { isUnsafePattern } from './safePattern';
import { COMPARISONS, ROW_ATTRIBUTES, TABLE_CHECK_TYPES, TABLE_SPEC_MAX_JSON } from './types';

const MAX_PATTERN = 200;
const MAX_TEXT = 500;
const MAX_COLUMNS = 100;
const SOURCES = ['native', 'aria', 'structural', 'manual'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = MAX_TEXT): v is string => typeof v === 'string' && v.length <= max;

/** A column in the list may have an empty header (an action column, or a table with no header at all). */
function listedColumn(v: unknown, where: string): string[] {
  if (!isObj(v) || !text(v.name, 200)) return [`${where} needs a column name.`];
  if (v.key !== undefined && !text(v.key, 200)) return [`${where} has a column key that is not text.`];
  if (v.index !== undefined && !(Number.isInteger(v.index) && (v.index as number) >= 0 && (v.index as number) < MAX_COLUMNS)) return [`${where} has a position that is not valid.`];
  return [];
}

/** The column a check refers to: it needs a header name, or else a key or a position to be found by. */
function column(v: unknown, where: string): string[] {
  const problems = listedColumn(v, where);
  if (problems.length) return problems;
  const c = v as Obj;
  return (c.name as string).trim() || c.key || c.index !== undefined ? [] : [`${where} needs a column name.`];
}

function row(v: unknown): string[] {
  if (!isObj(v)) return ['The row is missing.'];
  if (v.by === 'cell') {
    return [...column(v.column, 'The row key'), ...(text(v.value) ? [] : ['The row key needs a value.'])];
  }
  if (v.by === 'attr') {
    return (ROW_ATTRIBUTES as readonly string[]).includes(String(v.attr)) && text(v.value) ? [] : ['The row attribute is not supported.'];
  }
  if (v.by === 'index') return Number.isInteger(v.value) && (v.value as number) >= 1 && (v.value as number) <= 1_000_000 ? [] : ['The row number must be 1 or more.'];
  return ['The row is not identified by a cell, an attribute or a position.'];
}

function match(v: unknown): string[] {
  if (!isObj(v)) return ['The comparison is missing.'];
  switch (v.op) {
    case 'equals':
    case 'contains':
      return text(v.value) ? [] : ['The expected value is missing or too long.'];
    case 'matches': {
      if (!text(v.pattern, MAX_PATTERN) || !v.pattern) return [`The pattern is missing or longer than ${MAX_PATTERN} characters.`];
      if (isUnsafePattern(v.pattern)) return ['The pattern repeats a repeated group, which can freeze the page. Simplify it.'];
      try {
        new RegExp(v.pattern, v.ignoreCase ? 'i' : '');
      } catch {
        return ['The pattern is not a valid regular expression.'];
      }
      return [];
    }
    case 'number':
      return (COMPARISONS as readonly unknown[]).includes(v.cmp) && typeof v.value === 'number' && Number.isFinite(v.value) ? [] : ['The number comparison is incomplete.'];
    case 'empty':
    case 'notEmpty':
      return [];
    default:
      return ['The comparison is not supported.'];
  }
}

function check(v: unknown): string[] {
  if (!isObj(v) || !(TABLE_CHECK_TYPES as readonly unknown[]).includes(v.type)) return ['The table check type is not supported.'];
  switch (v.type) {
    case 'rowCount':
      return (COMPARISONS as readonly unknown[]).includes(v.cmp) && Number.isInteger(v.value) && (v.value as number) >= 0 && (v.value as number) <= 1_000_000
        ? []
        : ['The row count needs a comparison and a whole number of 0 or more.'];
    case 'row':
      return [...row(v.row), ...(typeof v.present === 'boolean' ? [] : ['Say whether the row should be there.'])];
    case 'cell':
      return [...row(v.row), ...column(v.column, 'The cell'), ...match(v.match)];
    case 'column':
      return [...column(v.column, 'The column rule'), ...(['every', 'some', 'none'].includes(String(v.quantifier)) ? [] : ['Choose every, some or no rows.']), ...match(v.match)];
    default:
      return [...column(v.column, 'The sorted check'), ...(['asc', 'desc'].includes(String(v.direction)) ? [] : ['Choose ascending or descending.']), ...(['text', 'number', 'date'].includes(String(v.as)) ? [] : ['Choose text, number or date order.'])];
  }
}

/**
 * What is wrong with a table check, in plain words; empty when it can run. The same rules run in the panel, the
 * console, the companion and (as SQL) the database, so a payload from sync or an edit cannot crash a run.
 */
export function validateTableSpec(spec: unknown): string[] {
  if (!isObj(spec)) return ['The table check is missing.'];
  const problems: string[] = [];
  if (spec.version !== 1) problems.push('The table check is from a newer version.');
  if (!SOURCES.includes(String(spec.source))) problems.push('The table kind is not supported.');
  if (!Array.isArray(spec.columns) || spec.columns.length > MAX_COLUMNS) problems.push(`A table has at most ${MAX_COLUMNS} columns.`);
  else spec.columns.forEach((c, i) => problems.push(...listedColumn(c, `Column ${i + 1}`)));
  if (spec.locate !== undefined && spec.locate !== 'columns') problems.push('The way to find the table is not supported.');
  if (spec.locateNth !== undefined && !(Number.isInteger(spec.locateNth) && (spec.locateNth as number) >= 1 && (spec.locateNth as number) <= 1000)) problems.push('The position among tables with the same columns is not valid.');
  if (spec.scope !== 'all' && spec.scope !== 'rendered') problems.push('Say whether all rows or the rows on the page are checked.');
  if (spec.layout !== undefined) {
    const l = spec.layout;
    if (!isObj(l) || !text(l.rowSelector) || !text(l.cellSelector) || (l.headerSelector !== undefined && !text(l.headerSelector))) problems.push('The table layout is incomplete.');
    else if (l.chunk !== undefined && !(Number.isInteger(l.chunk) && (l.chunk as number) >= 2 && (l.chunk as number) <= 100)) problems.push('The table layout has an invalid column count.');
  }
  problems.push(...check(spec.check));
  try {
    if (JSON.stringify(spec).length > TABLE_SPEC_MAX_JSON) problems.push('The table check is too large.');
  } catch {
    problems.push('The table check cannot be read.');
  }
  return problems;
}
