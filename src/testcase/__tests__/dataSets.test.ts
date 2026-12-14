import { describe, expect, it } from 'vitest';
import { buildRegressionSpec } from '../../regression/spec';
import type { ActionItem, RecordingSession } from '../../types/session';
import {
  applyDataRows,
  baseTestCaseId,
  dataSetColumns,
  groupByTestCase,
  moveDataRow,
  parseDataTable,
  patchDataRow,
  rowEntries,
  rowIdOf,
  splitDelimited,
  type DataSetColumn,
} from '../dataSets';
import { pipeline } from '../prepare';
import type { TestCase, TestCaseStep, TestDataRow } from '../types';

const RECORDED_AT = Date.UTC(2026, 11, 14, 10);

const session = {
  id: 'tc1', targetId: 't', targetLabel: 'Tax filing', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/file',
  status: 'stopped', collector: 'Stopped', startedAt: RECORDED_AT, stoppedAt: RECORDED_AT + 1, segments: [], gaps: [],
  testData: [
    { name: 'email', envName: 'TEST_EMAIL', kind: 'email', secret: false, fieldLabel: 'Email', defaultValue: 'asha@example.com' },
    { name: 'apiKey', envName: 'TEST_API_KEY', kind: 'secret', secret: true, fieldLabel: 'API key', defaultValue: '' },
  ],
} as RecordingSession;

const act = (id: string, o: Partial<ActionItem>): ActionItem => ({
  id, sessionId: 'tc1', step: 1, kind: 'click', label: `Click on "${id}"`, timestamp: RECORDED_AT + Number(id.slice(1)) * 1000,
  selector: `[data-testid="${id}"]`, durationMs: 0, result: 'Clicked', ...o,
});
const input = (id: string, field: string, value: string, extra: Partial<ActionItem> = {}) =>
  act(id, { kind: 'input', label: `Type "${value}" in "${field}" field`, inputValue: value, ...extra });

const actions: ActionItem[] = [
  input('a1', 'PAN', 'ABCDE1234F'),
  input('a2', 'Email', 'TEST_DATA.email', { dataRef: 'email' }),
  input('a3', 'API key', 'TEST_DATA.apiKey', { dataRef: 'apiKey' }),
  input('a4', 'Filing date', '2026-12-15'),
  act('a5', { label: 'Click on "Verify"' }),
  input('a6', 'Annual income', '1200000'),
  act('a7', { label: 'Click on "Submit"' }),
];

const step = (n: number, actionId: string, o: Partial<TestCaseStep> = {}): TestCaseStep => ({
  id: `s${n}`, actionId, step: n, action: `Step ${n}`, expected: '', assertion: null, assertValue: '', target: '',
  observed: '', validation: 'observed', included: true, edited: false, ...o,
});

const steps = [
  step(1, 'a1'), step(2, 'a2'), step(3, 'a3'), step(4, 'a4'),
  step(5, 'a5', { assertion: 'text_contains', assertValue: 'PAN verified', target: '#status', frameSelector: '#kyc' }),
  step(6, 'a6'),
  step(7, 'a7', { assertion: 'text_contains', assertValue: 'Return filed', target: '#done' }),
];

const testCase = (o: Partial<TestCase> = {}): TestCase => ({
  id: 'tc1', sessionId: 'tc1', title: 'File a return', objective: '', preconditions: '', steps, status: 'approved',
  generatedAt: 0, reviewer: 'Kiran', decidedAt: RECORDED_AT, recording: { session, actions, checkpoints: [] }, ...o,
});

const row = (id: string, o: Partial<TestDataRow> = {}): TestDataRow => ({ id, name: '', enabled: true, values: {}, ...o });

const asList = (out: TestCase | readonly TestCase[]) => (Array.isArray(out) ? out : [out]) as TestCase[];

describe('dataSetColumns', () => {
  it('lists one column per typed value, keyed by action id, with secret columns not editable', () => {
    const columns = dataSetColumns(testCase());
    expect(columns.map((c) => [c.actionId, c.column, c.editable])).toEqual([
      ['a1', 'PAN', true],
      ['a2', 'Email', true],
      ['a3', 'API key', false],
      ['a4', 'Filing date', true],
      ['a6', 'Annual income', true],
    ]);
    expect(columns.find((c) => c.actionId === 'a3')).toMatchObject({ secret: true, recorded: '' });
    expect(columns.find((c) => c.actionId === 'a1')?.recorded).toBe('ABCDE1234F');
    // Dates near the recording day are made up at run time, so there is no recorded value to show.
    expect(columns.find((c) => c.actionId === 'a4')?.recorded).toBe('');
  });

  it('leaves out removed steps, and is empty without a recording', () => {
    expect(dataSetColumns(testCase({ steps: steps.map((s) => (s.id === 's6' ? { ...s, included: false } : s)) })).map((c) => c.actionId)).not.toContain('a6');
    expect(dataSetColumns(testCase({ recording: undefined }))).toEqual([]);
  });

  it('reads a draft from the recording it is given', () => {
    const draft = testCase({ recording: undefined, status: 'draft' });
    expect(dataSetColumns(draft, { session, actions, checkpoints: [] })).toHaveLength(5);
  });
});

describe('applyDataRows', () => {
  it('returns the test case unchanged without rows or without enabled rows', () => {
    const tc = testCase();
    expect(applyDataRows(tc)).toBe(tc);
    const off = testCase({ dataSets: [row('r1', { enabled: false })] });
    expect(applyDataRows(off)).toBe(off);
  });

  it('makes one test case per enabled row with its own id and title, and leaves the input alone', () => {
    const tc = testCase({ dataSets: [row('r1', { name: 'Valid PAN' }), row('r2', { enabled: false }), row('r3')] });
    const before = structuredClone(tc);
    const out = asList(applyDataRows(tc));
    expect(out.map((t) => [t.id, t.title])).toEqual([
      ['tc1::r1', 'File a return · Valid PAN'],
      ['tc1::r3', 'File a return · Row 3'],
    ]);
    expect(out.every((t) => t.dataSets === undefined)).toBe(true);
    expect(tc).toEqual(before);
  });

  it('writes the row values into the cloned recording as exact values, dropping the test data link', () => {
    const tc = testCase({ dataSets: [row('r1', { values: { a1: 'ZZZZZ9999Z', a2: 'ravi@example.com', a3: 'leaked', a4: '2026-12-16' } })] });
    const [run] = asList(applyDataRows(tc));
    const byId = new Map(run!.recording!.actions.map((a) => [a.id, a]));
    expect(byId.get('a1')).toMatchObject({ inputValue: 'ZZZZZ9999Z', exactValue: true });
    expect(byId.get('a2')).toMatchObject({ inputValue: 'ravi@example.com', exactValue: true });
    expect(byId.get('a2')).not.toHaveProperty('dataRef');
    // Secret columns always come from the environment.
    expect(byId.get('a3')).toMatchObject({ inputValue: 'TEST_DATA.apiKey', dataRef: 'apiKey' });
    expect(byId.get('a3')).not.toHaveProperty('exactValue');
    // An empty cell keeps what was recorded.
    expect(byId.get('a6')).toBe(tc.recording!.actions[5]);
  });

  it('replaces the outcome step expectation and, with stopAfter, drops every later step', () => {
    const outcome = { stepId: 's5', assertion: 'text_contains' as const, value: 'Invalid PAN', stopAfter: true };
    const [run] = asList(applyDataRows(testCase({ dataSets: [row('neg', { name: 'Invalid PAN', outcome })] })));
    const s5 = run!.steps.find((s) => s.id === 's5')!;
    expect(s5).toMatchObject({ assertion: 'text_contains', assertValue: 'Invalid PAN', target: 'body', included: true });
    expect(s5.frameSelector).toBeUndefined();
    expect(run!.steps.filter((s) => s.included).map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4', 's5']);
  });

  it('keeps the step target for element checks and later steps without stopAfter, and ignores an unknown step', () => {
    const keep = { stepId: 's7', assertion: 'visible' as const, value: '', stopAfter: false };
    const [run] = asList(applyDataRows(testCase({ dataSets: [row('r', { outcome: keep })] })));
    expect(run!.steps.find((s) => s.id === 's7')).toMatchObject({ assertion: 'visible', target: '#done', expected: 'Visible' });
    expect(run!.steps.every((s) => s.included)).toBe(true);
    const [gone] = asList(applyDataRows(testCase({ dataSets: [row('r', { outcome: { ...keep, stepId: 'nope', stopAfter: true } })] })));
    expect(gone!.steps).toEqual(steps);
  });

  it('keeps every run title within the 500 characters a test case title may have', () => {
    const [run] = asList(applyDataRows(testCase({ title: 'x'.repeat(500), dataSets: [row('r', { name: 'Zero income' })] })));
    expect(run!.title.length).toBeLessThanOrEqual(500);
    expect(run!.title.endsWith(' · Zero income')).toBe(true);
  });

  it('gives the spec the row value, the replaced check, and none of the steps after the row ends', () => {
    const outcome = { stepId: 's5', assertion: 'text_contains' as const, value: 'Invalid PAN', stopAfter: true };
    const tc = testCase({ dataSets: [row('neg', { name: 'Invalid PAN', values: { a1: 'BAD', a2: 'new@example.com', a4: '2026-12-16' }, outcome })] });
    const [run] = pipeline(applyDataRows)([tc]);
    const built = buildRegressionSpec(run!)!;
    expect(built.spec).toContain('test("File a return · Invalid PAN"');
    expect(built.spec).toContain('.fill("BAD")');
    // A row value wins over test data and over the relative date the recorded value would have become.
    expect(built.spec).toContain('.fill("new@example.com")');
    expect(built.spec).not.toContain('.fill(TEST_DATA.email)');
    expect(built.spec).toContain('.fill("2026-12-16")');
    expect(built.spec).toContain('page.locator("body")');
    expect(built.spec).toContain('toContainText("Invalid PAN")');
    expect(built.spec).not.toContain('PAN verified');
    expect(built.spec).not.toContain('1200000');
    expect(built.spec).not.toContain('Return filed');
    expect(built.spec).not.toContain('"Submit"');
  });

  it('builds the stored values unchanged for a test case without rows', () => {
    const built = buildRegressionSpec(pipeline(applyDataRows)([testCase()])[0]!)!;
    expect(built.spec).toContain('.fill(TEST_DATA.email)');
    expect(built.spec).toContain('relativeDate(1');
    expect(built.spec).toContain('Return filed');
  });
});

describe('run ids', () => {
  it('maps a row run back to its stored test case', () => {
    expect(baseTestCaseId('tc1::r1')).toBe('tc1');
    expect(baseTestCaseId('tc1')).toBe('tc1');
    expect(rowIdOf('tc1::r1')).toBe('r1');
    expect(rowIdOf('tc1')).toBeUndefined();
  });

  it('groups results under their stored test case, in order', () => {
    const grouped = groupByTestCase([{ testCaseId: 'a::1' }, { testCaseId: 'b' }, { testCaseId: 'a::2' }]);
    expect([...grouped.entries()]).toEqual([
      ['a', [{ testCaseId: 'a::1' }, { testCaseId: 'a::2' }]],
      ['b', [{ testCaseId: 'b' }]],
    ]);
    expect(rowEntries({ a: 1, 'a::1': 2, 'ab::1': 3, 'a::2': 4 }, 'a')).toEqual([['a::1', 2], ['a::2', 4]]);
  });
});

describe('editing rows', () => {
  const rows = [row('r1'), row('r2', { outcome: { stepId: 's5', assertion: 'visible', value: '', stopAfter: false } }), row('r3')];

  it('patches one row and clears an outcome', () => {
    const next = patchDataRow(rows, 'r2', { name: 'Zero income', outcome: undefined });
    expect(next[1]).toEqual({ id: 'r2', name: 'Zero income', enabled: true, values: {} });
    expect(next[0]).toBe(rows[0]);
  });

  it('moves a row and ignores moves off either end', () => {
    expect(moveDataRow(rows, 'r1', 1).map((r) => r.id)).toEqual(['r2', 'r1', 'r3']);
    expect(moveDataRow(rows, 'r1', -1).map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(moveDataRow(rows, 'r3', 1).map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
  });
});

describe('parseDataTable', () => {
  const columns: DataSetColumn[] = [
    { actionId: 'a1', column: 'PAN', recorded: 'X', secret: false, editable: true },
    { actionId: 'a6', column: 'Annual income', recorded: '1', secret: false, editable: true },
    { actionId: 'a3', column: 'API key', recorded: '', secret: true, editable: false },
  ];

  it('reads tab-separated text copied from a spreadsheet, with a row name column', () => {
    const out = parseDataTable('Scenario\tPAN\tAnnual income\r\nValid\tABCDE1234F\t1200000\r\nZero income\tABCDE1234F\t0\r\n', columns);
    expect(out.problems).toEqual([]);
    expect(out.rows).toEqual([
      { name: 'Valid', values: { a1: 'ABCDE1234F', a6: '1200000' } },
      { name: 'Zero income', values: { a1: 'ABCDE1234F', a6: '0' } },
    ]);
  });

  it('reads CSV with quotes, doubled quotes, commas and line breaks inside cells, matching headers loosely', () => {
    const out = parseDataTable('﻿ pan ,"Annual  Income"\n"AB,CD","1 ""200""\n000"\n', columns);
    expect(out.rows).toEqual([{ name: '', values: { a1: 'AB,CD', a6: '1 "200"\n000' } }]);
  });

  it('keeps the recorded value for an empty or missing cell', () => {
    const out = parseDataTable('PAN,Annual income\nX1\n,5\n', columns);
    expect(out.rows).toEqual([{ name: '', values: { a1: 'X1' } }, { name: '', values: { a6: '5' } }]);
    expect(out.problems).toEqual([]);
  });

  it('reports unknown and secret columns and extra cells instead of throwing', () => {
    const out = parseDataTable('PAN,City,API key\nA,Pune,k,extra\n', columns);
    expect(out.rows).toEqual([{ name: '', values: { a1: 'A' } }]);
    expect(out.problems).toEqual([
      '"City" is not a typed field of this test case. That column was left out.',
      '"API key" is secret, so it is read from the environment. Its cells were left out.',
      'Row 1 has more cells than the header; the extra ones were left out.',
    ]);
  });

  it('asks for a header row when none of the columns match, and handles empty text', () => {
    expect(parseDataTable('ABCDE1234F,1200000\n', columns)).toMatchObject({ rows: [], problems: [expect.stringContaining('PAN, Annual income')] });
    expect(parseDataTable('  \n', columns).rows).toEqual([]);
    expect(parseDataTable('PAN\n', columns).problems).toEqual(['The table has a header but no rows.']);
    expect(parseDataTable('Row,x\n', []).problems).toContain('This test case types no values that a row can change.');
  });

  it('never keeps more than 200 rows', () => {
    const text = `PAN\n${Array.from({ length: 205 }, (_, i) => `P${i}`).join('\n')}`;
    const out = parseDataTable(text, columns);
    expect(out.rows).toHaveLength(200);
    expect(out.problems).toEqual(['Only the first 200 rows were kept.']);
  });

  it('splits quoted cells only at the start of a cell', () => {
    expect(splitDelimited('a"b,c\n', ',')).toEqual([['a"b', 'c']]);
  });
});
