import { SUITE_LIMITS, dataSetSchema, type DataSet } from '@bhramastra/api-contracts';

/**
 * Reads CSV text into rows of cells (RFC 4180): quoted cells may hold commas, doubled quotes and line breaks;
 * CRLF, LF and CR end a row; a leading byte order mark is dropped; lines that are completely empty are skipped.
 */
export function parseCsv(text: string): string[][] {
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let touched = false;

  const endRow = () => {
    row.push(cell);
    if (touched || row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    cell = '';
    touched = false;
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') { quoted = true; touched = true; }
    else if (ch === ',') { row.push(cell); cell = ''; touched = true; }
    else if (ch === '\r') { if (source[i + 1] === '\n') i++; endRow(); }
    else if (ch === '\n') endRow();
    else cell += ch;
  }
  if (touched || cell !== '' || row.length > 0) endRow();
  return rows;
}

export type DataFileResult = { ok: true; data: DataSet } | { ok: false; message: string };

function scalar(value: unknown): string | null {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

/** Turns an uploaded file into a data set, or says why not. Messages never repeat a cell value. */
export function dataFileToDataSet(format: 'csv' | 'json', text: string): DataFileResult {
  let columns: string[];
  let rows: Record<string, string>[];

  if (format === 'csv') {
    const table = parseCsv(text);
    const header = table[0];
    if (!header || header.every((name) => name.trim() === '')) return { ok: false, message: 'The file is empty. The first line must name the columns.' };
    columns = header.map((name) => name.trim());
    rows = [];
    for (let i = 1; i < table.length; i++) {
      const cells = table[i]!;
      if (cells.length > columns.length) return { ok: false, message: `Line ${i + 1} has more cells than the header has columns.` };
      rows.push(Object.fromEntries(columns.map((name, c) => [name, cells[c] ?? ''])));
    }
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, message: 'This is not valid JSON.' };
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((item) => typeof item !== 'object' || item === null || Array.isArray(item))) {
      return { ok: false, message: 'A JSON data file is a list of objects, one per run.' };
    }
    const names: string[] = [];
    rows = [];
    for (const item of parsed as Record<string, unknown>[]) {
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(item)) {
        const cell = scalar(value);
        if (cell === null) return { ok: false, message: `Only flat objects are supported: "${key}" holds a list or an object.` };
        if (!names.includes(key)) names.push(key);
        out[key] = cell;
      }
      rows.push(out);
    }
    columns = names;
    rows = rows.map((r) => Object.fromEntries(columns.map((name) => [name, r[name] ?? ''])));
  }

  if (rows.length > SUITE_LIMITS.dataRows) return { ok: false, message: `A data file can have ${SUITE_LIMITS.dataRows.toLocaleString('en-US')} rows.` };
  const checked = dataSetSchema.safeParse({ columns, rows });
  if (!checked.success) {
    return { ok: false, message: checked.error.issues[0]?.message ?? 'This data file cannot be used.' };
  }
  return { ok: true, data: checked.data };
}

/** The first rows of a data set for a preview, and how many are not shown. */
export function previewDataSet(data: DataSet, limit = 10): { columns: string[]; rows: Record<string, string>[]; more: number } {
  return { columns: data.columns, rows: data.rows.slice(0, limit), more: Math.max(0, data.rows.length - limit) };
}

export interface DataRun {
  /** Zero-based row number. */
  index: number;
  /** `data.<column>` to the cell, ready for `{{data.<column>}}`. */
  variables: Record<string, string>;
}

/** One run per row; a suite without a data file runs once, with no data variables. A file with no rows runs nothing. */
export function expandDataRows(suite: { data: DataSet | null }): DataRun[] {
  if (!suite.data) return [{ index: 0, variables: {} }];
  const { columns, rows } = suite.data;
  return rows.map((row, index) => ({
    index,
    variables: Object.fromEntries(columns.map((name) => [`data.${name}`, row[name] ?? ''])),
  }));
}
