import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { redactRecordingForUpload, redactTestCaseForUpload } from '../../backend/redactForUpload';
import { dataSetsOf } from '../../backend/testCaseSync';
import { testCaseSecrets } from '../../regression/ciEnv';
import { buildRegressionSpec } from '../../regression/spec';
import { applyRow, dataSetColumns, rowsDependingOn } from '../../testcase/dataSets';
import type { TestCase, TestCaseStep, TestDataRow } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { shareTestData } from '../share';

const session = {
  id: 'tc1', targetId: 't', targetLabel: 'Profile', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/profile',
  status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as unknown as RecordingSession;

const input = (id: string, field: string, value: string, over: Partial<ActionItem> = {}): ActionItem => ({
  id, sessionId: 'tc1', step: Number(id.slice(1)), kind: 'input', elementType: 'text box', timestamp: Number(id.slice(1)) * 1000,
  selector: `[data-testid="${id}"]`, durationMs: 0, label: `Enter "${value}" in "${field}" text box`, result: `Entered "${value}"`,
  inputValue: value, ...over,
});

const ADDRESS = '221B Baker Street';
const NOTE = 'A long delivery note that goes well past forty characters in total';
const actions = [
  input('a1', 'Address', ADDRESS),
  input('a2', 'Search', 'red shoes'),
  input('a3', 'Note', NOTE),
  input('a4', 'Email', 'asha@example.com'),
  input('a5', 'Street', 'Main Road', { elementType: 'dropdown' }),
];

const step = (n: number, actionId: string, over: Partial<TestCaseStep> = {}): TestCaseStep => ({
  id: `s${n}`, actionId, step: n, action: `Step ${n}`, expected: '', assertion: null, assertValue: '', target: '',
  observed: '', validation: 'observed', included: true, edited: false, ...over,
});

const testCase = (over: Partial<TestCase> = {}): TestCase => ({
  id: 'tc1', sessionId: 'tc1', title: 'Profile', objective: '', preconditions: '', status: 'approved', generatedAt: 0,
  reviewer: 'Kiran', decidedAt: 1,
  steps: actions.map((a, i) => step(i + 1, a.id, i === 4 ? { assertion: 'text_contains', assertValue: `Ships to ${ADDRESS}`, target: '#done' } : {})),
  recording: { session, actions, checkpoints: [] },
  ...over,
});

/** The test case as a teammate receives it. */
function received(tc: TestCase): TestCase {
  const wire = redactTestCaseForUpload(tc);
  return { ...tc, steps: wire.steps, dataSets: wire.data_sets, recording: redactRecordingForUpload(tc.recording!) };
}

/** Runs the spec's own TEST_DATA declaration against an environment. */
function testData(spec: string, env: Record<string, string>): Record<string, string> {
  const start = spec.indexOf('const requiredData');
  const end = spec.indexOf('\n};', spec.indexOf('const TEST_DATA')) + 3;
  const js = ts.transpileModule(spec.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function('process', `${js}; return TEST_DATA;`)({ env }) as Record<string, string>;
}

describe('sharing a test case', () => {
  const shared = received(testCase());

  it('sends no removed value anywhere, and only empty variables', () => {
    const wire = JSON.stringify(shared);
    for (const value of [ADDRESS, 'asha@example.com', 'Main Road', NOTE.slice(0, 30), '[personal data]']) expect(wire).not.toContain(value);
    expect(shared.recording!.session.testData!.map((v) => [v.envName, v.defaultValue])).toEqual([
      ['TEST_EMAIL', ''], ['TEST_ADDRESS', ''], ['TEST_NOTE', ''], ['TEST_STREET', ''],
    ]);
    expect(shared.recording!.actions[1]!.inputValue).toBe('red shoes');
  });

  it('types the variables, never a placeholder, and compares checks with the same value', () => {
    const { spec } = buildRegressionSpec(shared)!;
    expect(spec).toContain('.fill(TEST_DATA.address);');
    expect(spec).toContain('.fill("red shoes");');
    expect(spec).toContain('selectRecorded(page.getByTestId("a5"), TEST_DATA.street)');
    expect(spec).toMatch(/toContainText\(`Ships to \$\{TEST_DATA\.address\}`\)/);
  });

  it('reads the value from the environment and says what is missing', () => {
    const data = testData(buildRegressionSpec(shared)!.spec, { TEST_ADDRESS: '10 Downing Street', TEST_EMAIL: '' });
    expect(data.address).toBe('10 Downing Street');
    expect(() => data.email).toThrow('Missing test data for "Email": set the TEST_EMAIL environment variable');
  });

  it('asks CI for every variable without a value', () => {
    expect(testCaseSecrets(shared, false).map((s) => s.name).sort()).toEqual(['TEST_ADDRESS', 'TEST_EMAIL', 'TEST_NOTE', 'TEST_STREET']);
  });

  it('lets a data row give the value without asking the environment', () => {
    const columns = dataSetColumns(shared);
    const run = applyRow(shared, { id: 'r1', name: '', enabled: true, values: { a1: '4 Privet Drive' } }, 0, columns);
    expect(buildRegressionSpec(run)!.spec).toContain('.fill("4 Privet Drive");');
    const driven = buildRegressionSpec(shared, { dataDriven: {} })!.spec;
    expect(driven).toContain('.fill((row["Address"] ?? TEST_DATA.address));');
  });

  it('keeps the variables when a shared recording is shared again', () => {
    const again = redactRecordingForUpload(shared.recording!);
    expect(again.session.testData).toEqual(shared.recording!.session.testData);
    expect(again.actions).toEqual(shared.recording!.actions);
  });
});

describe('shareTestData', () => {
  it('keeps a password secret and does not scrub very short values from text', () => {
    const out = shareTestData([input('a1', 'Password', 'x'), input('a2', 'First name', 'Al')]);
    expect(out.testData.map((v) => v.secret)).toEqual([true, false]);
    expect(out.refs.map((r) => r.value)).not.toContain('Al');
    expect(out.actions[1]!.inputValue).toBe('TEST_DATA.firstName');
  });

  it('reuses one variable for one value and avoids TEST_ENV and names already used', () => {
    const known = [{ name: 'address', envName: 'TEST_ADDRESS', kind: 'personal', secret: false, fieldLabel: 'Address', defaultValue: 'x' } as const];
    const out = shareTestData([input('a1', 'Address', 'One Road'), input('a2', 'Address', 'One Road'), input('a3', 'Env address', 'Two'), input('a4', 'Env', NOTE)], known);
    expect(out.testData.map((v) => v.name)).toEqual(['address', 'address2', 'envAddress', 'env2']);
  });

  it('turns a URL with a query into a variable and keeps a plain one', () => {
    const out = shareTestData([input('a1', 'Link', 'https://a.example/x?t=1'), input('a2', 'Site', 'https://a.example')]);
    expect(out.actions.map((a) => a.inputValue)).toEqual(['TEST_DATA.link', 'https://a.example']);
  });
});

describe('data rows on a shared test case', () => {
  const rows: TestDataRow[] = [
    { id: 'r1', name: 'Recorded', enabled: true, values: { a1: ADDRESS, a2: 'hats' } },
    { id: 'r2', name: 'Other', enabled: true, values: { a4: 'second@example.com' } },
  ];
  const shared = received(testCase({ dataSets: rows }));

  it('leaves out removed values and records which, unless the cell held the recorded value', () => {
    expect(shared.dataSets).toEqual([
      { id: 'r1', name: 'Recorded', enabled: true, values: { a2: 'hats' } },
      { id: 'r2', name: 'Other', enabled: true, values: {}, redacted: ['a4'] },
    ]);
    expect(rowsDependingOn(shared, ['s4'])).toContain('Other');
  });

  it('survives the trip through the workspace', () => {
    expect(dataSetsOf({ data_sets: shared.dataSets })).toEqual(shared.dataSets);
  });

  it('asks for a row value of its own instead of replaying another one', () => {
    const run = applyRow(shared, shared.dataSets![1]!, 1);
    const { spec } = buildRegressionSpec(run)!;
    expect(spec).toContain('.fill(TEST_DATA.row2Email);');
    expect(() => testData(spec, {}).row2Email).toThrow('TEST_ROW2_EMAIL');
    const filled = applyRow(shared, { ...shared.dataSets![1]!, values: { a4: 'mine@example.com' } }, 1);
    expect(buildRegressionSpec(filled)!.spec).toContain('.fill("mine@example.com");');
  });
});

describe('a test case shared before values became variables', () => {
  const old = testCase({
    steps: [step(1, 'a1')],
    recording: { session, actions: [input('a1', 'Address', '[personal data]')], checkpoints: [] },
  });

  it('fails with what to set instead of typing the placeholder', () => {
    const { spec } = buildRegressionSpec(old)!;
    expect(spec).not.toContain('.fill("[personal data]")');
    expect(spec).toContain('.fill(requiredData("TEST_REMOVED_1", "Address"));');
    expect(spec).toContain('const requiredData');
    const driven = buildRegressionSpec(old, { dataDriven: {} })!;
    expect(driven.spec).toContain('(row["Address"] ?? requiredData("TEST_REMOVED_1", "Address"))');
    expect(driven.columns![0]!.recorded).toBe('');
  });
});
