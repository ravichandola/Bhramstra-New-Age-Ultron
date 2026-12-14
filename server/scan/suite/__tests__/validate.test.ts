import { describe, expect, it } from 'vitest';
import { MAX_SUITE_ITEMS, validateSuiteRunRequest, validateTestCase } from '../validate.ts';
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
