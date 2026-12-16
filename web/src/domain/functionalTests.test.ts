import { describe, expect, it } from 'vitest';
import {
  groupSpecs, isActive, isAll, progressText, RUN_ID, SPEC_PATH, specLabel, specsToRequest, stripAnsi, testsIn, toggleArea,
  type FunctionalRun, type FunctionalSpec,
} from './functionalTests';

const spec = (path: string, tests = 2): FunctionalSpec => ({ path, area: path.split('/')[0] as FunctionalSpec['area'], label: specLabel(path), tests });
const SPECS = [spec('cross/team.spec.ts', 4), spec('admin/members.spec.ts', 5), spec('admin/ci-tokens.spec.ts', 4), spec('extension/record.spec.ts', 5)];

const run = (over: Partial<FunctionalRun> = {}): FunctionalRun => ({
  version: 1, id: '20261216T101530Z-k3f9qa', status: 'running', phase: 'tests', phaseText: null, startedAt: '', finishedAt: null,
  durationMs: null, specs: [], grep: null, headed: false, built: false, counts: { total: 0, done: 0, passed: 0, failed: 0, skipped: 0 },
  failures: [], message: null, hasReport: false, ...over,
});

describe('patterns', () => {
  it.each(['admin/ci-tokens.spec.ts', 'extension/scan-and-more.spec.ts', 'cross/team.spec.ts'])('accepts %s', (p) => {
    expect(SPEC_PATH.test(p)).toBe(true);
  });
  it.each(['../admin/x.spec.ts', 'admin/../x.spec.ts', '-admin/x.spec.ts', 'admin/X.spec.ts', 'support/data.ts', 'admin/x.spec.ts --ui', 'admin/sub/x.spec.ts'])(
    'refuses %s', (p) => {
      expect(SPEC_PATH.test(p)).toBe(false);
    },
  );
  it('matches run ids made of a UTC time and six characters only', () => {
    expect(RUN_ID.test('20261216T101530Z-k3f9qa')).toBe(true);
    expect(RUN_ID.test('20261216T101530Z-k3f9qa/../x')).toBe(false);
    expect(RUN_ID.test('..')).toBe(false);
  });
});

describe('specLabel', () => {
  it.each([
    ['admin/ci-tokens.spec.ts', 'CI tokens'],
    ['cross/record-to-review.spec.ts', 'Record to review'],
    ['extension/sign-in.spec.ts', 'Sign in'],
    ['admin/auth.spec.ts', 'Auth'],
  ])('%s → %s', (path, label) => {
    expect(specLabel(path)).toBe(label);
  });
});

describe('selection', () => {
  it('groups specs by area in suite order, sorted by label, without empty areas', () => {
    expect(groupSpecs(SPECS).map((g) => [g.label, g.specs.map((s) => s.label)])).toEqual([
      ['Admin Console', ['CI tokens', 'Members']],
      ['Extension', ['Record']],
      ['Across both', ['Team']],
    ]);
    expect(groupSpecs([])).toEqual([]);
  });

  it('ticks and unticks a whole area and keeps the rest', () => {
    const on = toggleArea(['cross/team.spec.ts'], 'admin', SPECS, true);
    expect(on.sort()).toEqual(['admin/ci-tokens.spec.ts', 'admin/members.spec.ts', 'cross/team.spec.ts']);
    expect(toggleArea(on, 'admin', SPECS, false)).toEqual(['cross/team.spec.ts']);
  });

  it('sends an empty list for everything, else the sorted unique choice', () => {
    expect(isAll(SPECS.map((s) => s.path), SPECS)).toBe(true);
    expect(specsToRequest(SPECS.map((s) => s.path), SPECS)).toEqual([]);
    expect(specsToRequest(['cross/team.spec.ts', 'admin/members.spec.ts', 'cross/team.spec.ts'], SPECS)).toEqual(['admin/members.spec.ts', 'cross/team.spec.ts']);
    expect(isAll([], [])).toBe(false);
  });

  it('counts the tests in a selection', () => {
    expect(testsIn(['admin/members.spec.ts', 'cross/team.spec.ts', 'gone.spec.ts'], SPECS)).toBe(9);
  });
});

describe('progressText', () => {
  it('shows the step while getting ready', () => {
    expect(progressText(run({ status: 'preparing', phaseText: 'Starting Docker' }))).toBe('Starting Docker');
    expect(progressText(run({ status: 'preparing' }))).toBe('Getting ready');
  });

  it('shows done of total while running, and the counts after', () => {
    expect(progressText(run())).toBe('Starting the tests');
    expect(progressText(run({ counts: { total: 10, done: 3, passed: 2, failed: 1, skipped: 0 } }))).toBe('3 of 10 tests · 2 passed, 1 failed');
    expect(progressText(run({ status: 'failed', counts: { total: 10, done: 10, passed: 8, failed: 1, skipped: 1 } }))).toBe('8 passed, 1 failed, 1 skipped of 10');
  });

  it('names the status when the run never reached its tests', () => {
    expect(progressText(run({ status: 'error' }))).toBe('Could not run');
    expect(progressText(run({ status: 'interrupted' }))).toBe('Interrupted');
  });

  it('knows which runs are still going', () => {
    expect(isActive(run({ status: 'preparing' }))).toBe(true);
    expect(isActive(run({ status: 'cancelled' }))).toBe(false);
  });
});

it('stripAnsi removes colour codes', () => {
  expect(stripAnsi('\u001b[2mexpect(\u001b[22m\u001b[31mreceived\u001b[39m')).toBe('expect(received');
});
