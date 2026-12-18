import { describe, expect, it } from 'vitest';
import { MAX_ITEMS_PER_RECORDING, MAX_STEPS_PER_TEST, MAX_SUITE_ITEMS, validateSuiteRunRequest, validateTestCase } from '../validate.ts';
import { authorizedTestCase } from './fixtures.ts';

const ok = (items = [authorizedTestCase('a')]) => ({ suiteId: 'default-suite', items: items.map((testCase) => ({ testCase })) });

describe('validateSuiteRunRequest', () => {
  it('accepts a normal request and keeps only known fields', () => {
    const r = validateSuiteRunRequest({ ...ok(), baseUrl: 'https://staging.example.com/app', headed: true, extra: 'x' });
    expect(r.ok && r.value).toMatchObject({ suiteId: 'default-suite', baseUrl: 'https://staging.example.com', headed: true });
    expect(r.ok && r.value).not.toHaveProperty('extra');
  });

  it.each([
    ['not an object', 'x'],
    ['no items', { suiteId: 's', items: [] }],
    ['bad suite id', { ...ok(), suiteId: '../etc' }],
    ['bad base url', { ...ok(), baseUrl: 'ftp://x' }],
    ['credentials in base url', { ...ok(), baseUrl: 'https://u:p@x.com' }],
    ['headed not boolean', { ...ok(), headed: 'yes' }],
    ['bad auth profile', { ...ok(), auth: { profile: '../../secret' } }],
    ['bad login path', { ...ok(), auth: { profile: 'p', loginPath: 'https://evil.example.com' } }],
    ['unknown provider', { ...ok(), auth: { profile: 'p', provider: 'eval' } }],
    ['half credentials', { ...ok(), auth: { profile: 'p', credentials: { username: 'u' } } }],
    ['duplicate test case', ok([authorizedTestCase('a'), authorizedTestCase('a')])],
    ['too many items', { suiteId: 's', items: Array.from({ length: MAX_SUITE_ITEMS + 1 }, (_, i) => ({ testCase: authorizedTestCase(`t${i}`) })) }],
  ])('rejects %s', (_name, body) => {
    expect(validateSuiteRunRequest(body).ok).toBe(false);
  });
});

describe('auth in a suite request', () => {
  it('keeps only known auth fields', () => {
    const r = validateSuiteRunRequest({ ...ok(), auth: { profile: 'staging.example.com', loginPath: '/login', provider: 'github', credentials: { username: 'u', password: 'p@ss' }, extra: 1 } });
    expect(r.ok && r.value.auth).toEqual({ profile: 'staging.example.com', loginPath: '/login', provider: 'github', credentials: { username: 'u', password: 'p@ss' } });
  });
});

describe('validateTestCase', () => {
  it('only runs authorized test cases', () => {
    expect(validateTestCase(authorizedTestCase('a', undefined, { status: 'submitted' }))).toMatchObject({ ok: false });
    expect(validateTestCase(authorizedTestCase('a', undefined, { status: 'draft' }))).toMatchObject({ ok: false });
  });

  it('needs the stored recording', () => {
    expect(validateTestCase(authorizedTestCase('a', undefined, { recording: undefined }))).toMatchObject({ ok: false });
  });

  it('rejects a malformed step, action or checkpoint', () => {
    const tc = authorizedTestCase('a');
    expect(validateTestCase({ ...tc, steps: [{ ...tc.steps[0], included: 'yes' }] }).ok).toBe(false);
    expect(validateTestCase({ ...tc, steps: [{ ...tc.steps[0], assertion: 'run_code' }] }).ok).toBe(false);
    expect(validateTestCase({ ...tc, recording: { ...tc.recording!, actions: [{ id: 1 }] } }).ok).toBe(false);
    expect(validateTestCase({ ...tc, recording: { ...tc.recording!, checkpoints: [{ id: 'c', kind: 'eval' }] } }).ok).toBe(false);
    expect(validateTestCase({ ...tc, id: 'a/../b' }).ok).toBe(false);
  });

  it('accepts one data row of a test case, and nothing else after the separator', () => {
    const tc = authorizedTestCase('a');
    expect(validateTestCase({ ...tc, id: 'session-1::row-2f1c' }).ok).toBe(true);
    expect(validateTestCase({ ...tc, id: 'a::b::c' }).ok).toBe(false);
    expect(validateTestCase({ ...tc, id: 'a::' }).ok).toBe(false);
    expect(validateTestCase({ ...tc, id: 'a:b' }).ok).toBe(false);
  });

  it('rejects a malformed wait hint', () => {
    const tc = authorizedTestCase('a');
    const action = { ...tc.recording!.actions[0]!, waits: { responses: [{ method: 'GET', path: 5 }] } };
    expect(validateTestCase({ ...tc, recording: { ...tc.recording!, actions: [action] } }).ok).toBe(false);
  });
});

describe('table checks', () => {
  const table = { version: 1, source: 'native', scope: 'rendered', columns: [{ name: 'Status' }], check: { type: 'rowCount', cmp: 'gte', value: 1 } };
  const withStep = (over: Record<string, unknown>) => {
    const tc = authorizedTestCase('a');
    return { ...tc, steps: [{ ...tc.steps[0], ...over }] };
  };
  const withCheckpoint = (over: Record<string, unknown>) => {
    const tc = authorizedTestCase('a');
    const cp = { id: 'c', kind: 'table', selector: 'table', expectedValue: '', actualValue: '', createdAt: 1, table, ...over };
    return { ...tc, recording: { ...tc.recording!, checkpoints: [cp] } };
  };

  it('accepts a table step and a table checkpoint with a valid payload', () => {
    expect(validateTestCase(withStep({ assertion: 'table', table })).ok).toBe(true);
    expect(validateTestCase(withCheckpoint({})).ok).toBe(true);
  });

  it('refuses a table kind with no payload, a malformed one or an unknown check', () => {
    expect(validateTestCase(withStep({ assertion: 'table' })).ok).toBe(false);
    expect(validateTestCase(withStep({ assertion: 'table', table: 'x' })).ok).toBe(false);
    expect(validateTestCase(withStep({ assertion: 'table', table: { ...table, check: { type: 'eval' } } })).ok).toBe(false);
    expect(validateTestCase(withCheckpoint({ table: undefined })).ok).toBe(false);
    expect(validateTestCase(withCheckpoint({ table: { ...table, version: 2 } })).ok).toBe(false);
  });

  it('refuses a payload over 20,000 characters', () => {
    const big = { ...table, layout: { rowSelector: 'tr', cellSelector: 'td', headerSelector: 'x'.repeat(20_001) } };
    expect(validateTestCase(withStep({ assertion: 'table', table: big })).ok).toBe(false);
    expect(validateTestCase(withCheckpoint({ table: big })).ok).toBe(false);
  });
});

describe('canvas gestures', () => {
  const gesture = { type: 'path', path: [[0, 0, 0], [1, 1, 100]], box: { width: 300, height: 100 }, holdMs: 0, durationMs: 100 };
  const withGesture = (g: unknown) => {
    const tc = authorizedTestCase('a');
    return { ...tc, recording: { ...tc.recording!, actions: [{ ...tc.recording!.actions[0], gesture: g }] } };
  };
  it('accepts a valid gesture and refuses a malformed one', () => {
    expect(validateTestCase(withGesture(gesture)).ok).toBe(true);
    expect(validateTestCase(withGesture({ ...gesture, path: [[Number.NaN, 0, 0]] })).ok).toBe(false);
    expect(validateTestCase(withGesture({ ...gesture, type: 'eval' })).ok).toBe(false);
    expect(validateTestCase(withGesture('x')).ok).toBe(false);
  });
});

describe('validateTestCase limits', () => {
  const tc = authorizedTestCase('lim');
  const stepsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ ...tc.steps[0], id: `s${i}`, step: i + 1 }));
  const actionsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ ...tc.recording!.actions[0], id: `a${i}`, step: i + 1 }));

  it('accepts exactly the step maximum and names the limit and count one past it', () => {
    expect(validateTestCase({ ...tc, steps: stepsOf(MAX_STEPS_PER_TEST) }).ok).toBe(true);
    const r = validateTestCase({ ...tc, steps: stepsOf(MAX_STEPS_PER_TEST + 1) });
    expect(!r.ok && r.error).toContain(`${MAX_STEPS_PER_TEST + 1} steps`);
    expect(!r.ok && r.error).toContain(`up to ${MAX_STEPS_PER_TEST}`);
  });

  it('accepts exactly 2,000 recorded items and names the limit and count one past it', () => {
    const rec = (n: number) => ({ ...tc.recording!, actions: actionsOf(n), checkpoints: [] });
    expect(validateTestCase({ ...tc, recording: rec(MAX_ITEMS_PER_RECORDING) }).ok).toBe(true);
    const r = validateTestCase({ ...tc, recording: rec(MAX_ITEMS_PER_RECORDING + 1) });
    expect(!r.ok && r.error).toContain('2001');
    expect(!r.ok && r.error).toContain('2000');
  });
});

describe('typed text', () => {
  const withValue = (n: number) => {
    const tc = authorizedTestCase('typed');
    return { ...tc, recording: { ...tc.recording!, actions: [{ ...tc.recording!.actions[0], kind: 'input', inputValue: 'x'.repeat(n) }] } };
  };
  it('accepts a typed value of exactly 100,000 characters and refuses one more', () => {
    expect(validateTestCase(withValue(100_000)).ok).toBe(true);
    expect(validateTestCase(withValue(100_001)).ok).toBe(false);
  });
});

describe('PDF checks', () => {
  const pdf = { version: 1, from: 'download', check: { type: 'text', op: 'contains', value: 'Total' } };
  const withStep = (over: Record<string, unknown>) => {
    const tc = authorizedTestCase('a');
    return { ...tc, steps: [{ ...tc.steps[0], ...over }] };
  };
  const withCheckpoint = (over: Record<string, unknown>) => {
    const tc = authorizedTestCase('a');
    const cp = { id: 'c', kind: 'pdf', selector: 'body', expectedValue: '', actualValue: '', createdAt: 1, pdf, ...over };
    return { ...tc, recording: { ...tc.recording!, checkpoints: [cp] } };
  };

  it('accepts a PDF step and a PDF checkpoint with a valid payload', () => {
    expect(validateTestCase(withStep({ assertion: 'pdf', pdf })).ok).toBe(true);
    expect(validateTestCase(withCheckpoint({})).ok).toBe(true);
  });

  it('refuses a PDF kind with no payload, a malformed one, an unknown check or an oversized one', () => {
    expect(validateTestCase(withStep({ assertion: 'pdf' })).ok).toBe(false);
    expect(validateTestCase(withStep({ assertion: 'pdf', pdf: 'x' })).ok).toBe(false);
    expect(validateTestCase(withStep({ assertion: 'pdf', pdf: { ...pdf, check: { type: 'ocr' } } })).ok).toBe(false);
    expect(validateTestCase(withCheckpoint({ pdf: undefined })).ok).toBe(false);
    expect(validateTestCase(withCheckpoint({ pdf: { ...pdf, check: { type: 'text', op: 'contains', value: 'x'.repeat(2001) } } })).ok).toBe(false);
  });

  it('does not take a table payload for a PDF check', () => {
    expect(validateTestCase(withStep({ assertion: 'pdf', table: pdf })).ok).toBe(false);
  });
});
