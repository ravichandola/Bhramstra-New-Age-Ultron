// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_SPECS, validateStartRequest } from './request';

const known = new Set(['admin/members.spec.ts', 'cross/team.spec.ts']);

describe('validateStartRequest', () => {
  it('accepts known specs, sorted, with defaults for the options', () => {
    expect(validateStartRequest({ specs: ['cross/team.spec.ts', 'admin/members.spec.ts'] }, known)).toEqual({
      ok: true, value: { specs: ['admin/members.spec.ts', 'cross/team.spec.ts'], grep: null, headed: false, rebuild: false },
    });
  });

  it('accepts an empty list (every spec) and the options, ignoring other fields', () => {
    expect(validateStartRequest({ specs: [], grep: '@negative', headed: true, rebuild: true, shell: 'rm -rf /' }, known)).toEqual({
      ok: true, value: { specs: [], grep: '@negative', headed: true, rebuild: true },
    });
  });

  it.each([
    ['nothing', null, 'Send the specs to run.'],
    ['a list body', [], 'Send the specs to run.'],
    ['no specs', {}, 'specs must be a list of spec files.'],
    ['a string', { specs: 'admin/members.spec.ts' }, 'specs must be a list of spec files.'],
    ['a number in the list', { specs: [1] }, 'specs must be a list of spec files.'],
    ['a duplicate', { specs: ['cross/team.spec.ts', 'cross/team.spec.ts'] }, 'A spec file is listed twice.'],
    ['a path out of the suite', { specs: ['../../package.json'] }, '"../../package.json" is not a spec file of the suite.'],
    ['a flag', { specs: ['--ui'] }, '"--ui" is not a spec file of the suite.'],
    ['a flag after a path', { specs: ['admin/members.spec.ts --headed'] }, '"admin/members.spec.ts --headed" is not a spec file of the suite.'],
    ['a deleted spec', { specs: ['admin/gone.spec.ts'] }, 'admin/gone.spec.ts is not there any more. Reload the page.'],
    ['another tag', { specs: [], grep: '@smoke' }, 'grep must be @positive, @negative or null.'],
    ['a string for headed', { specs: [], headed: 'yes' }, 'headed and rebuild must be true or false.'],
    ['a number for rebuild', { specs: [], rebuild: 1 }, 'headed and rebuild must be true or false.'],
  ])('refuses %s', (_name, body, error) => {
    expect(validateStartRequest(body, known)).toEqual({ ok: false, error });
  });

  it(`refuses more than ${MAX_SPECS} specs`, () => {
    const specs = Array.from({ length: MAX_SPECS + 1 }, (_, i) => `admin/s${i}.spec.ts`);
    expect(validateStartRequest({ specs }, known)).toEqual({ ok: false, error: `Choose at most ${MAX_SPECS} spec files.` });
  });

  it('cuts a very long bad path in the message', () => {
    const result = validateStartRequest({ specs: ['x'.repeat(500)] }, known);
    expect(result.ok === false && result.error.length).toBeLessThan(120);
  });
});
