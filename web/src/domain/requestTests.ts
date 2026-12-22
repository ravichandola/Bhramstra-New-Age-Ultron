import {
  assertionSpecSchema,
  extractionSpecSchema,
  type AssertionSpec,
  type ExtractionSpec,
} from '@bhramastra/api-contracts';

/**
 * The editable shape of a check. A row keeps what was typed (text), so a half-finished row is not lost; it becomes a
 * saved `AssertionSpec` only when it is valid. Pure: no React, no storage.
 */
export type TestType = 'status' | 'header' | 'jsonPath' | 'jsonSchema' | 'responseTime' | 'bodyContains';

export interface TestRow {
  id: number;
  type: TestType;
  op: string;
  /** Header name or JSON path. Empty for the other types. */
  target: string;
  /** What the response is compared with, as typed. */
  expected: string;
}

export interface ExtractionRow {
  id: number;
  name: string;
  from: ExtractionSpec['from'];
  expr: string;
}

export const TEST_TYPES: Record<TestType, { label: string; ops: { value: string; label: string }[]; target?: string; expected?: string }> = {
  status: {
    label: 'Status code',
    ops: [{ value: 'eq', label: 'is' }, { value: 'in', label: 'is one of' }, { value: 'range', label: 'is between' }],
    expected: 'Code, codes (200, 204) or range (200-299)',
  },
  header: {
    label: 'Header',
    ops: [{ value: 'exists', label: 'exists' }, { value: 'eq', label: 'equals' }, { value: 'contains', label: 'contains' }, { value: 'matches', label: 'matches pattern' }],
    target: 'Header name',
    expected: 'Value',
  },
  jsonPath: {
    label: 'JSON value',
    ops: [
      { value: 'exists', label: 'exists' }, { value: 'eq', label: 'equals' }, { value: 'neq', label: 'does not equal' },
      { value: 'contains', label: 'contains' }, { value: 'matches', label: 'matches pattern' },
      { value: 'gt', label: 'is above' }, { value: 'gte', label: 'is at least' }, { value: 'lt', label: 'is below' }, { value: 'lte', label: 'is at most' },
    ],
    target: 'JSON path, for example $.data.id',
    expected: 'Value (7, true, null, or "text")',
  },
  jsonSchema: { label: 'JSON Schema', ops: [{ value: 'valid', label: 'is valid' }], expected: 'JSON Schema' },
  responseTime: { label: 'Response time', ops: [{ value: 'max', label: 'is at most' }], expected: 'Milliseconds' },
  bodyContains: {
    label: 'Body text',
    ops: [{ value: 'sensitive', label: 'contains (case-sensitive)' }, { value: 'insensitive', label: 'contains (any case)' }],
    expected: 'Text',
  },
};

export const EXTRACTION_SOURCES: Record<ExtractionSpec['from'], { label: string; expr: string }> = {
  jsonPath: { label: 'JSON value', expr: 'JSON path, for example $.access_token' },
  header: { label: 'Header', expr: 'Header name' },
  regex: { label: 'Body pattern', expr: 'Pattern; the first group is kept' },
};

export const EMPTY_TEST: Omit<TestRow, 'id'> = { type: 'status', op: 'eq', target: '', expected: '200' };

export function blankTest(id: number, type: TestType = 'status'): TestRow {
  const defaults: Record<TestType, Omit<TestRow, 'id'>> = {
    status: EMPTY_TEST,
    header: { type: 'header', op: 'exists', target: '', expected: '' },
    jsonPath: { type: 'jsonPath', op: 'exists', target: '$.', expected: '' },
    jsonSchema: { type: 'jsonSchema', op: 'valid', target: '', expected: '{\n  "type": "object"\n}' },
    responseTime: { type: 'responseTime', op: 'max', target: '', expected: '1000' },
    bodyContains: { type: 'bodyContains', op: 'sensitive', target: '', expected: '' },
  };
  return { id, ...defaults[type] };
}

export type RowResult<T> = { ok: true; spec: T } | { ok: false; error: string };

const needsValue = (row: TestRow) => !(row.op === 'exists');

function parseScalar(text: string): string | number | boolean | null {
  const trimmed = text.trim();
  if (trimmed === '') return text;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed === null || typeof parsed === 'string' || typeof parsed === 'number' || typeof parsed === 'boolean') return parsed;
  } catch {
    // Not JSON: it is plain text.
  }
  return text;
}

const toInt = (text: string): number | null => (/^\s*\d{1,9}\s*$/.test(text) ? Number(text) : null);

/** Turns a row into a saved check, or says in plain words what is missing. */
export function rowToSpec(row: TestRow): RowResult<AssertionSpec> {
  const fail = (error: string): RowResult<AssertionSpec> => ({ ok: false, error });
  let candidate: unknown;
  switch (row.type) {
    case 'status': {
      if (row.op === 'eq') {
        const value = toInt(row.expected);
        if (value === null) return fail('Enter a status code, such as 200.');
        candidate = { type: 'status', op: 'eq', value };
      } else if (row.op === 'in') {
        const values = row.expected.split(',').map((part) => toInt(part));
        if (values.length === 0 || values.some((v) => v === null)) return fail('Enter status codes separated by commas, such as 200, 204.');
        candidate = { type: 'status', op: 'in', values };
      } else {
        const match = /^\s*(\d{3})\s*-\s*(\d{3})\s*$/.exec(row.expected);
        if (!match) return fail('Enter a range such as 200-299.');
        candidate = { type: 'status', op: 'range', min: Number(match[1]), max: Number(match[2]) };
      }
      break;
    }
    case 'header': {
      if (!row.target.trim()) return fail('Enter a header name.');
      if (needsValue(row) && row.expected === '') return fail('Enter the value to compare with.');
      candidate = needsValue(row)
        ? { type: 'header', name: row.target.trim(), op: row.op, value: row.expected }
        : { type: 'header', name: row.target.trim(), op: 'exists' };
      break;
    }
    case 'jsonPath': {
      if (!row.target.trim().startsWith('$')) return fail('A JSON path starts with $, for example $.data.id.');
      if (!needsValue(row)) { candidate = { type: 'jsonPath', path: row.target.trim(), op: 'exists' }; break; }
      if (row.expected.trim() === '') return fail('Enter the value to compare with.');
      const numeric = ['gt', 'gte', 'lt', 'lte'].includes(row.op);
      const value = numeric ? Number(row.expected) : row.op === 'eq' || row.op === 'neq' ? parseScalar(row.expected) : row.expected;
      if (numeric && !Number.isFinite(value as number)) return fail('Enter a number.');
      candidate = { type: 'jsonPath', path: row.target.trim(), op: row.op, value };
      break;
    }
    case 'jsonSchema': {
      let schema: unknown;
      try {
        schema = JSON.parse(row.expected);
      } catch {
        return fail('The schema is not valid JSON.');
      }
      if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return fail('The schema must be a JSON object.');
      candidate = { type: 'jsonSchema', schema };
      break;
    }
    case 'responseTime': {
      const maxMs = toInt(row.expected);
      if (maxMs === null || maxMs < 1) return fail('Enter a number of milliseconds.');
      candidate = { type: 'responseTime', maxMs };
      break;
    }
    case 'bodyContains': {
      if (row.expected === '') return fail('Enter the text to look for.');
      candidate = { type: 'bodyContains', text: row.expected, caseSensitive: row.op !== 'insensitive' };
      break;
    }
  }
  const parsed = assertionSpecSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, spec: parsed.data };
  const message = parsed.error.issues.map((issue) => issue.message).find((m) => /credential|too large/i.test(m));
  if (row.type === 'status' && row.op === 'range') return fail('The first code must not be above the second.');
  return fail(message ?? 'This check is not set up correctly.');
}

/** The row a saved check opens as. */
export function specToRow(spec: AssertionSpec, id: number): TestRow {
  switch (spec.type) {
    case 'status':
      if (spec.op === 'eq') return { id, type: 'status', op: 'eq', target: '', expected: String(spec.value) };
      if (spec.op === 'in') return { id, type: 'status', op: 'in', target: '', expected: spec.values.join(', ') };
      return { id, type: 'status', op: 'range', target: '', expected: `${spec.min}-${spec.max}` };
    case 'header':
      return { id, type: 'header', op: spec.op, target: spec.name, expected: spec.op === 'exists' ? '' : spec.value };
    case 'jsonPath':
      return { id, type: 'jsonPath', op: spec.op, target: spec.path, expected: spec.op === 'exists' ? '' : typeof spec.value === 'string' ? (spec.op === 'eq' || spec.op === 'neq') && parseScalar(spec.value) !== spec.value ? JSON.stringify(spec.value) : spec.value : JSON.stringify(spec.value) };
    case 'jsonSchema':
      return { id, type: 'jsonSchema', op: 'valid', target: '', expected: JSON.stringify(spec.schema, null, 2) };
    case 'responseTime':
      return { id, type: 'responseTime', op: 'max', target: '', expected: String(spec.maxMs) };
    case 'bodyContains':
      return { id, type: 'bodyContains', op: spec.caseSensitive ? 'sensitive' : 'insensitive', target: '', expected: spec.text };
  }
}

export function extractionRowToSpec(row: ExtractionRow): RowResult<ExtractionSpec> {
  if (!row.name.trim()) return { ok: false, error: 'Enter a variable name.' };
  if (!row.expr.trim()) return { ok: false, error: row.from === 'header' ? 'Enter a header name.' : 'Enter where to take the value from.' };
  const parsed = extractionSpecSchema.safeParse({ name: row.name.trim(), from: row.from, expr: row.expr.trim() });
  return parsed.success ? { ok: true, spec: parsed.data } : { ok: false, error: 'Use letters, digits and _ in the name; it cannot start with a digit.' };
}

export function specToExtractionRow(spec: ExtractionSpec, id: number): ExtractionRow {
  return { id, name: spec.name, from: spec.from, expr: spec.expr };
}

/** Everything that stops these rows being saved, by row id. Empty means all rows are valid. */
export function testErrors(tests: readonly TestRow[], extractions: readonly ExtractionRow[]): Map<string, string> {
  const errors = new Map<string, string>();
  for (const row of tests) { const r = rowToSpec(row); if (!r.ok) errors.set(`test-${row.id}`, r.error); }
  const names = new Set<string>();
  for (const row of extractions) {
    const r = extractionRowToSpec(row);
    if (!r.ok) errors.set(`extraction-${row.id}`, r.error);
    else if (names.has(r.spec.name)) errors.set(`extraction-${row.id}`, 'Another extraction already uses this name.');
    else names.add(r.spec.name);
  }
  return errors;
}

/** The specs to save. Callers check `testErrors` first. */
export function rowsToSpecs(tests: readonly TestRow[], extractions: readonly ExtractionRow[]): { assertions: AssertionSpec[]; extractions: ExtractionSpec[] } {
  const assertions: AssertionSpec[] = [];
  for (const row of tests) { const r = rowToSpec(row); if (r.ok) assertions.push(r.spec); }
  const specs: ExtractionSpec[] = [];
  for (const row of extractions) { const r = extractionRowToSpec(row); if (r.ok) specs.push(r.spec); }
  return { assertions, extractions: specs };
}
