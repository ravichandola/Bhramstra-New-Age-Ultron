import { describe, expect, it } from 'vitest';
import { applyExtraction, displayValue, mergeVariables, NO_RUN_VARIABLES } from './runVariables';

describe('run variables', () => {
  it('stores extracted values, marks credentials secret, and a later value replaces an earlier one', () => {
    const a = applyExtraction(NO_RUN_VARIABLES, { token: 't1', page: '2' }, new Set(), 'Login');
    expect(a.token).toMatchObject({ secret: true, from: 'Login' });
    expect(a.page).toMatchObject({ secret: false });
    const b = applyExtraction(a, { page: '3' }, new Set(), 'List');
    expect(b.page).toMatchObject({ value: '3', from: 'List' });
    expect(a.page!.value).toBe('2');
  });
  it('treats a name the engine flagged as secret even when it does not look like one', () => {
    expect(applyExtraction(NO_RUN_VARIABLES, { x: 'v' }, new Set(['x']), 'R').x!.secret).toBe(true);
  });
  it('merges profile < run < typed, and an empty typed value does not hide a run value', () => {
    const run = applyExtraction(NO_RUN_VARIABLES, { token: 'run' }, new Set(), 'Login');
    expect(mergeVariables({ token: 'profile', host: 'h' }, run, [['token', ''], ['host', '']])).toEqual({ token: 'run', host: 'h' });
    expect(mergeVariables({ token: 'profile' }, run, [['token', 'typed']])).toEqual({ token: 'typed' });
  });
  it('never shows a secret value', () => {
    const run = applyExtraction(NO_RUN_VARIABLES, { token: 'SECRET', page: '2' }, new Set(), 'R');
    expect(displayValue(run.token!)).not.toContain('SECRET');
    expect(displayValue(run.page!)).toBe('2');
  });
});
