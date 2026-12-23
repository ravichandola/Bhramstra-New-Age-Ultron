import { dataColumns } from '../services/exportService';
import { CHECKPOINT_KIND_LABELS } from '../shared/checkpointKinds';
import { columnKey, ROW_NAME_HEADER } from '../testdata/columns';
import { variableName } from '../testdata/plan';
import { isRemovedValue } from '../testdata/removed';
import type { ActionItem, TestVariable } from '../types/session';
import { planTestCase } from './export';
import type { TestCaseTransform } from './prepare';
import type { TestCase, TestCaseRecording, TestCaseStep, TestDataOutcome, TestDataRow } from './types';

/**
 * Data sets: one recorded journey, run once per row of values. A row replaces typed values (keyed by the input
 * step's action id) and, for a negative path, the expectation of one step and where the journey ends.
 * Pure: no storage, no UI.
 */

/** Joins a stored test case id and a row id into the id of one row's run. */
export const ROW_ID_SEPARATOR = '::';

/** A typed value a row can replace. */
export interface DataSetColumn {
  actionId: string;
  /** Header name, from the field's label ("PAN", "Annual income"). */
  column: string;
  /** What was typed while recording; empty when the spec makes it up (relative dates, unique sign-up values) or it is secret. */
  recorded: string;
  /** Secret test data: never stored in a row, always read from the environment at run time. */
  secret: boolean;
  editable: boolean;
}

/** The stored test case a run belongs to: `tc::row` -> `tc`, anything else unchanged. */
export function baseTestCaseId(id: string): string {
  const at = id.indexOf(ROW_ID_SEPARATOR);
  return at === -1 ? id : id.slice(0, at);
}

/** The row of a run id, or undefined for a test case run as stored. */
export function rowIdOf(id: string): string | undefined {
  const at = id.indexOf(ROW_ID_SEPARATOR);
  return at === -1 ? undefined : id.slice(at + ROW_ID_SEPARATOR.length);
}

export const rowRunId = (testCaseId: string, rowId: string): string => `${testCaseId}${ROW_ID_SEPARATOR}${rowId}`;

/** Items (results, statuses) grouped under the stored test case they belong to, in their original order. */
export function groupByTestCase<T extends { testCaseId: string }>(items: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const key = baseTestCaseId(item.testCaseId);
    out.set(key, [...(out.get(key) ?? []), item]);
  }
  return out;
}

/** The entries of a record keyed by run id that are rows of one stored test case. */
export function rowEntries<T>(byRunId: Readonly<Record<string, T>>, testCaseId: string): Array<[runId: string, value: T]> {
  return Object.entries(byRunId).filter(([id]) => id !== testCaseId && baseTestCaseId(id) === testCaseId);
}

/**
 * The columns a row can fill: one per typed value of the replayed steps, as the data-driven export names them.
 * Read from the given recording (a draft has none stored yet), else the stored one.
 */
export function dataSetColumns(tc: TestCase, recording: TestCaseRecording | undefined = tc.recording): DataSetColumn[] {
  if (!recording) return [];
  const { session, actions, checkpoints } = recording;
  const { outActions } = planTestCase(tc, actions, checkpoints);
  const byId = new Map(outActions.map((a) => [a.id, a]));
  return dataColumns(session, outActions).map((c) => {
    const ref = byId.get(c.actionId)?.dataRef;
    const secret = !!ref && !!session.testData?.find((v) => v.name === ref)?.secret;
    return { ...c, secret, editable: !secret };
  });
}

/** The display name of a row: its own, or its position. */
export const rowName = (row: Pick<TestDataRow, 'name'>, index: number): string => row.name.trim() || `Row ${index + 1}`;

/** Run titles stay within the 500 characters a test case title may have; the row's name is never cut. */
const MAX_TITLE = 500;
function rowTitle(title: string, name: string): string {
  const row = name.slice(0, 100);
  return `${title.slice(0, MAX_TITLE - row.length - 3)} · ${row}`;
}

/** A typed value from the row: written as given, never turned into a test-data variable, date or unique value. */
function withRowValue(action: ActionItem, value: string): ActionItem {
  const { dataRef, ...rest } = action;
  return { ...rest, inputValue: value, exactValue: true, ...(dataRef ? { replacesRef: dataRef } : {}) };
}

/**
 * A row whose value was removed on sharing must not fall back to the recorded one: each such field reads its own
 * variable (`TEST_ROW2_EMAIL`), so the run asks for it.
 */
function removedValues(tc: TestCase, row: TestDataRow, index: number, columns: readonly DataSetColumn[]): Map<string, TestVariable> {
  const taken = new Set((tc.recording?.session.testData ?? []).map((v) => v.name));
  const out = new Map<string, TestVariable>();
  for (const column of columns) {
    const cell = row.values[column.actionId];
    // Removed on sharing, either left out and listed, or (in older cases) replaced by a placeholder.
    const gone = cell ? isRemovedValue(cell) : !!row.redacted?.includes(column.actionId);
    if (!column.editable || !gone) continue;
    const { name, envName } = variableName(`row${index + 1} ${column.column}`, 'personal', taken);
    taken.add(name);
    out.set(column.actionId, { name, envName, kind: 'personal', secret: false, fieldLabel: `${column.column}, ${rowName(row, index)}`, defaultValue: '' });
  }
  return out;
}

/** The step the row's outcome checks, with that expectation instead of its own. */
function withOutcome(step: TestCaseStep, outcome: TestDataOutcome): TestCaseStep {
  const label = CHECKPOINT_KIND_LABELS[outcome.assertion];
  // Text a negative path shows ("Invalid PAN") can appear anywhere, not in the element the step acted on.
  const anywhere = outcome.assertion === 'text_contains';
  const { frameSelector: _frame, ...rest } = step;
  return {
    ...(anywhere ? rest : step),
    assertion: outcome.assertion,
    assertValue: outcome.value,
    expected: outcome.value ? `${label}: ${outcome.value}` : label,
    ...(anywhere ? { target: 'body', fragile: false } : {}),
    included: true,
    edited: true,
  };
}

/** Steps with the outcome applied: its step checks the row's expectation and, with stopAfter, is the last one. */
function stepsFor(steps: readonly TestCaseStep[], outcome: TestDataOutcome | undefined): TestCaseStep[] {
  const at = outcome ? steps.findIndex((s) => s.id === outcome.stepId) : -1;
  if (!outcome || at === -1) return [...steps];
  return steps.map((s, i) => (i === at ? withOutcome(s, outcome) : outcome.stopAfter && i > at ? { ...s, included: false } : s));
}

/** One row's run: its id, title, typed values and outcome. Values for unknown or secret columns are ignored. */
export function applyRow(tc: TestCase, row: TestDataRow, index: number, columns = dataSetColumns(tc)): TestCase {
  const editable = new Set(columns.filter((c) => c.editable).map((c) => c.actionId));
  const value = (id: string) => (editable.has(id) && row.values[id] ? row.values[id] : undefined);
  const { dataSets: _rows, ...rest } = tc;
  const removed = removedValues(tc, row, index, columns);
  return {
    ...rest,
    id: rowRunId(tc.id, row.id),
    title: rowTitle(tc.title, rowName(row, index)),
    steps: stepsFor(tc.steps, row.outcome),
    ...(tc.recording
      ? {
          recording: {
            ...tc.recording,
            ...(removed.size
              ? { session: { ...tc.recording.session, testData: [...(tc.recording.session.testData ?? []), ...removed.values()] } }
              : {}),
            actions: tc.recording.actions.map((a) => {
              const missing = removed.get(a.id);
              if (missing) return { ...a, inputValue: `TEST_DATA.${missing.name}`, dataRef: missing.name, exactValue: false, ...(a.dataRef ? { replacesRef: a.dataRef } : {}) };
              const v = value(a.id);
              return v === undefined ? a : withRowValue(a, v);
            }),
          },
        }
      : {}),
  };
}

/**
 * The preparer stage: one test case per enabled row. Without rows (or with every row switched off) the test case
 * runs as stored.
 */
export const applyDataRows: TestCaseTransform = (tc) => {
  const rows = (tc.dataSets ?? []).map((row, index) => ({ row, index })).filter(({ row }) => row.enabled);
  if (rows.length === 0) return tc;
  const columns = dataSetColumns(tc);
  return rows.map(({ row, index }) => applyRow(tc, row, index, columns));
};

// ---------------------------------------------------------------------------------------------------------
// Editing rows (pure; the store persists the result)
// ---------------------------------------------------------------------------------------------------------

/**
 * Names of the data rows that set a value in, or end at, one of these steps. Moving or deleting such a step would
 * leave the row pointing at nothing, so it would quietly replay the recorded happy path and pass.
 */
export function rowsDependingOn(tc: TestCase, stepIds: readonly string[]): string[] {
  const gone = new Set(stepIds);
  const actionIds = new Set(actionsOnlyIn(tc, gone));
  return (tc.dataSets ?? []).flatMap((row, index) =>
    (row.outcome && gone.has(row.outcome.stepId)) || [...actionIds].some((id) => row.values[id] || row.redacted?.includes(id)) ? [rowName(row, index)] : []
  );
}

/** Action ids that only these steps replay: once the steps move away, a row value keyed by one reaches nothing. */
function actionsOnlyIn(tc: TestCase, gone: ReadonlySet<string>): string[] {
  const stillUsed = new Set(tc.steps.filter((s) => !gone.has(s.id)).map((s) => s.actionId));
  return tc.steps.filter((s) => gone.has(s.id) && s.actionId && !stillUsed.has(s.actionId)).map((s) => s.actionId!);
}

/**
 * The data rows with everything that depends on these steps let go, for when the steps move into a block (a
 * block's steps run the same for every row). A typed value is dropped. A row that ended in these steps is switched
 * off and loses its outcome, because without it the row would quietly replay the happy path and pass.
 */
export function releaseRowsFrom(tc: TestCase, stepIds: readonly string[]): TestDataRow[] | undefined {
  if (!tc.dataSets) return undefined;
  const gone = new Set(stepIds);
  const actionIds = new Set(actionsOnlyIn(tc, gone));
  return tc.dataSets.map((row) => {
    const values = Object.fromEntries(Object.entries(row.values).filter(([id]) => !actionIds.has(id)));
    const endedHere = !!row.outcome && gone.has(row.outcome.stepId);
    const { outcome: _outcome, ...rest } = row;
    if (!endedHere && Object.keys(values).length === Object.keys(row.values).length) return row;
    return { ...rest, values, ...(endedHere ? { enabled: false } : row.outcome ? { outcome: row.outcome } : {}) };
  });
}

export const MAX_DATA_ROWS = 200;

export function newDataRow(id: string, name = ''): TestDataRow {
  return { id, name, enabled: true, values: {} };
}

export type DataRowPatch = Partial<Pick<TestDataRow, 'name' | 'enabled' | 'values' | 'outcome'>>;

export function patchDataRow(rows: readonly TestDataRow[], rowId: string, patch: DataRowPatch): TestDataRow[] {
  return rows.map((r) => {
    if (r.id !== rowId) return r;
    const next = { ...r, ...patch };
    if ('outcome' in patch && !patch.outcome) delete next.outcome;
    return next;
  });
}

export function moveDataRow(rows: readonly TestDataRow[], rowId: string, delta: -1 | 1): TestDataRow[] {
  const from = rows.findIndex((r) => r.id === rowId);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= rows.length) return [...rows];
  const next = [...rows];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

// ---------------------------------------------------------------------------------------------------------
// Pasting from a spreadsheet
// ---------------------------------------------------------------------------------------------------------

export interface ParsedDataTable {
  rows: Array<Pick<TestDataRow, 'name' | 'values'>>;
  /** What was left out and why, for people. Parsing never throws. */
  problems: string[];
}


/** Cells of delimited text: quotes may hold the delimiter, line breaks and doubled quotes. */
export function splitDelimited(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/**
 * Rows from text copied out of a spreadsheet (tab-separated) or a CSV file. The first line names the columns:
 * field names as the table shows them, plus an optional "Row" (or "Scenario") column for the row's name.
 * Unknown and secret columns, extra cells and rows past the limit are reported and left out.
 */
export function parseDataTable(text: string, columns: readonly DataSetColumn[]): ParsedDataTable {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const lines = splitDelimited(clean, firstLine.includes('\t') ? '\t' : ',');
  const [header, ...body] = lines;
  if (!header) return { rows: [], problems: ['Nothing to paste. Copy the table with its header row.'] };

  const problems: string[] = [];
  const byName = new Map(columns.map((c) => [columnKey(c.column), c]));
  const used = new Set<string>();
  let nameAt = -1;
  const targets = header.map((cell, i) => {
    const key = columnKey(cell);
    const column = byName.get(key);
    if (column && !used.has(column.actionId)) {
      used.add(column.actionId);
      if (column.editable) return column.actionId;
      problems.push(`"${column.column}" is secret, so it is read from the environment. Its cells were left out.`);
      return null;
    }
    if (!column && nameAt === -1 && ROW_NAME_HEADER.test(key)) {
      nameAt = i;
      return null;
    }
    if (key) problems.push(`"${cell.trim()}" is not a typed field of this test case. That column was left out.`);
    return null;
  });
  if (!targets.some(Boolean)) {
    const names = columns.filter((c) => c.editable).map((c) => c.column);
    // Nothing matched: the first line is most likely data, so naming its cells as columns would only confuse.
    return {
      rows: [],
      problems: [
        names.length
          ? `The first row must name the columns: ${names.join(', ')}.`
          : 'This test case types no values that a row can change.',
      ],
    };
  }

  if (body.length > MAX_DATA_ROWS) problems.push(`Only the first ${MAX_DATA_ROWS} rows were kept.`);
  const rows = body.slice(0, MAX_DATA_ROWS).map((cells, r) => {
    if (cells.length > header.length) problems.push(`Row ${r + 1} has more cells than the header; the extra ones were left out.`);
    const values: Record<string, string> = {};
    targets.forEach((actionId, i) => {
      const value = cells[i];
      if (actionId && value !== undefined && value !== '') values[actionId] = value;
    });
    return { name: nameAt >= 0 ? (cells[nameAt] ?? '').trim() : '', values };
  });
  if (rows.length === 0) problems.push('The table has a header but no rows.');
  return { rows, problems };
}
