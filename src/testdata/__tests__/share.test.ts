import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { redactRecordingForUpload, redactTestCaseForUpload } from '../../backend/redactForUpload';
import { dataSetsOf } from '../../backend/testCaseSync';
import { testCaseSecrets } from '../../regression/ciEnv';
import { buildRegressionSpec } from '../../regression/spec';
import { applyRow, dataSetColumns, rowsDependingOn } from '../../testcase/dataSets';
import type { TestCase, TestCaseStep, TestDataRow } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { scrubValues } from '../plan';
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
    expect(out.refs.find((r) => r.value === 'Al')!.match).toBe('quoted');
    expect(out.actions[1]!.label).not.toContain('"Al"');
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
    expect(spec).toContain('.fill(requiredData("TEST_REMOVED_ADDRESS", "Address"));');
    expect(spec).toContain('const requiredData');
    const driven = buildRegressionSpec(old, { dataDriven: {} })!;
    expect(driven.spec).toContain('(row["Address"] ?? requiredData("TEST_REMOVED_ADDRESS", "Address"))');
    expect(driven.columns![0]!.recorded).toBe('');
  });
});

describe('a removed value anywhere else in the recording', () => {
  const rich = [
    input('a1', 'First name', 'Priya Nair Kumari Sharma Venkatesh Iyer Rao'),
    input('a2', 'Secret answer', 'rexy'),
    input('a3', 'Nickname', 'rexy'),
    input('a4', 'Address', ADDRESS, {
      selector: `[title="${ADDRESS}"]`,
      outcome: { titleChangedTo: `Saved ${ADDRESS}`, appeared: [{ selector: '#m', text: `Saved ${ADDRESS}` }] } as unknown as ActionItem['outcome'],
      locator: {
        candidates: [
          { id: 'bad', steps: [{ kind: 'role', role: 'textbox', name: ADDRESS }], matchCount: 1, fragile: false, reason: '' },
          { id: 'good', steps: [{ kind: 'testId', value: 'a4' }], matchCount: 1, fragile: false, reason: '' },
        ],
        selectedId: 'bad',
      } as unknown as ActionItem['locator'],
    }),
    input('a5', 'Message asha@example.com', NOTE),
  ];
  const rows: TestDataRow[] = [
    { id: 'r1', name: 'For 10 Downing Street', enabled: true, values: { a1: 'Meera', a2: 'fluffy', a3: 'fluffy', a4: '10 Downing Street' } },
  ];
  const shared = received(testCase({ steps: rich.map((a, i) => step(i + 1, a.id)), recording: { session, actions: rich, checkpoints: [] }, dataSets: rows }));

  it('leaves no trace of it in the upload', () => {
    const wire = JSON.stringify(shared);
    for (const value of [ADDRESS, 'rexy', 'fluffy', 'asha@example.com', 'AshaExample', 'Downing', 'Priya']) expect(wire).not.toContain(value);
    expect(shared.recording!.actions[3]!.locator).toMatchObject({ selectedId: 'good', candidates: [{ id: 'good' }] });
    expect(shared.recording!.actions[2]!.dataRef).toBe(shared.recording!.actions[1]!.dataRef);
    expect(shared.dataSets![0]!.redacted).toEqual(expect.arrayContaining(['a2', 'a3', 'a4']));
  });

  it('matches a name as a whole word only, also in a route', () => {
    const out = shareTestData([input('a1', 'First name', 'Ann', { elementType: 'password' })]);
    expect(out.testData).toHaveLength(1);
    const refs = [{ value: 'Ann', ref: 'TEST_DATA.name', match: 'word' as const }];
    expect(scrubValues('Annual income of Ann at /u/Ann/x, TEST_DATA.Ann', refs)).toBe('Annual income of TEST_DATA.name at /u/TEST_DATA.name/x, TEST_DATA.Ann');
    expect(scrubValues('?q=221B%20Baker+Street', [{ value: '221B Baker', ref: 'R' }])).toBe('?q=R+Street');
  });
});

describe('a data row value and the checks that show the replaced one', () => {
  it('compares with the row value and asks CI for nothing else', () => {
    const tc = testCase({ steps: [step(1, 'a1', { assertion: 'text_contains', assertValue: `Ships to ${ADDRESS}`, target: '#done' })], recording: { session, actions: [input('a1', 'Address', ADDRESS)], checkpoints: [] } });
    const run = applyRow(received(tc), { id: 'r1', name: '', enabled: true, values: { a1: '4 Privet Drive' } }, 0);
    expect(buildRegressionSpec(run)!.spec).toContain('toContainText(`Ships to ${"4 Privet Drive"}`)');
    expect(testCaseSecrets(run, false)).toEqual([]);
  });
});

describe('long text shared as a cut preview', () => {
  it('is asked for, not typed, and CI is told its variable', () => {
    const preview = 'Meri salary bahut kam hai aur main kaa…';
    const old = testCase({ steps: [step(1, 'a1')], recording: { session, actions: [input('a1', 'Delivery note', preview)], checkpoints: [] } });
    expect(buildRegressionSpec(old)!.spec).toContain('.fill(requiredData("TEST_REMOVED_DELIVERY_NOTE", "Delivery note"));');
    expect(testCaseSecrets(old, false).map((s) => s.name)).toEqual(['TEST_REMOVED_DELIVERY_NOTE']);
  });
});

describe('a removed value inside a route', () => {
  it('is filled in from this run instead of being visited as text', () => {
    const visit: ActionItem = { ...input('a2', 'x', 'x'), kind: 'navigation', elementType: undefined, inputValue: undefined, label: 'Open /users/Priya/orders', result: 'Page → /users/Priya/orders' };
    const tc = testCase({ steps: [step(1, 'a1'), step(2, 'a2')], recording: { session, actions: [input('a1', 'Secret answer', 'Priya'), visit], checkpoints: [] } });
    const shared = received(tc);
    expect(JSON.stringify(shared)).not.toContain('Priya');
    expect(buildRegressionSpec(shared)!.spec).toContain('=== `/users/${TEST_DATA.secretAnswer}/orders`');
  });
});

describe('a removed value the replay or the page still needs', () => {
  const click: ActionItem = {
    ...input('a2', 'x', 'x'), kind: 'click', elementType: 'link', inputValue: undefined, label: 'Click "Home" link', result: 'Clicked',
    selector: '#pay-41234',
    locator: { candidates: [{ id: 'c', steps: [{ kind: 'role', role: 'link', name: 'Home' }], matchCount: 1, fragile: false, reason: '' }], selectedId: 'c', frames: [] } as unknown as ActionItem['locator'],
  };
  const tc = testCase({
    steps: [step(1, 'a1'), step(2, 'a2', { assertion: 'text_contains', assertValue: 'No results for "Home"', target: '#none' })],
    recording: { session: { ...session, entryRoute: '/users/Home' }, actions: [input('a1', 'Address type', 'Home', { elementType: 'dropdown', label: 'Select "Home" in "Address type" dropdown' }), click], checkpoints: [] },
  });

  it('fills it into locators, the entry route and checks, keeping the page quotes', () => {
    const shared = received(tc);
    const { spec } = buildRegressionSpec(shared)!;
    expect(spec).toContain('getByRole("link", { name: `${TEST_DATA.addressType}`, exact: true })');
    expect(spec).toContain('${BASE_URL}/users/${encodeURIComponent(TEST_DATA.addressType)}');
    expect(spec).toContain('toContainText(`No results for "${TEST_DATA.addressType}"`)');
  });

  it('does not rewrite a longer number that holds a short secret', () => {
    const refs = shareTestData([input('a1', 'CVV', '123', { elementType: 'password' })]).refs;
    expect(scrubValues('#pay-41234 code 123', refs, true)).toBe('#pay-41234 code TEST_DATA.cvv');
  });

  it('removes a long value the page shows cut, and a name written without spaces', () => {
    const long = shareTestData([input('a1', 'Note', NOTE)]).refs;
    expect(scrubValues(`Shown: ${NOTE.slice(0, 55)}`, long, true)).toBe('Shown: TEST_DATA.note');
    expect(scrubValues('ようこそ田中太郎さん', [{ value: '田中太郎', ref: 'R', match: 'word' }])).toBe('ようこそRさん');
  });

  it('asks for a cell an older share left as a placeholder', () => {
    const run = applyRow(testCase(), { id: 'r1', name: '', enabled: true, values: { a1: '[personal data]' } }, 0);
    const { spec } = buildRegressionSpec(run)!;
    expect(spec).not.toContain('.fill("[personal data]")');
    expect(spec).toContain('.fill(TEST_DATA.row1Address);');
  });
});
