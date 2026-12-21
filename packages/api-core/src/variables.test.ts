import { describe, expect, it } from 'vitest';
import { CompileFailure, createTemplateResolver, type CompileOptions } from './variables.ts';

describe('Workbench variable profiles (WB-REQ-02, WB-ENV-01)', () => {
  it.each(['native', 'postman'] as const)('checks own values in scope order with the %s profile', (profile) => {
    const options: CompileOptions = {
      profile,
      approved: true,
      scopes: {
        local: { shared: '', first: 'local' },
        data: { shared: 'data', first: 'data', second: 'data' },
        environment: { second: 'environment', third: 'environment' },
        collection: { third: 'collection', fourth: 'collection' },
        workspace: { fourth: 'workspace', fifth: 'workspace' },
      },
    };
    const { resolve } = createTemplateResolver(options);
    expect(resolve('{{shared}}|{{first}}|{{ second }}|{{third}}|{{fourth}}|{{fifth}}'))
      .toBe('|local|data|environment|collection|workspace');
    expect(() => resolve('{{constructor}}')).toThrow(CompileFailure);
  });

  it('gives Postman drafts one warning per missing variable and preserves each literal', () => {
    const { resolve, warnings } = createTemplateResolver({ profile: 'postman' });
    expect(resolve('{{missing}} {{ missing }}')).toBe('{{missing}} {{ missing }}');
    expect(warnings()).toEqual([{ code: 'missing_variable', name: 'missing' }]);
  });

  it.each<CompileOptions>([{}, { profile: 'postman', approved: true }])('requires all variables for %o', (options) => {
    const { resolve } = createTemplateResolver(options);
    expect(() => resolve('{{missing}}')).toThrow('missing_variable');
  });

  it('substitutes a registered dynamic variable per occurrence and does not expand returned text', () => {
    let next = 0;
    const { resolve } = createTemplateResolver({
      scopes: { environment: { counter: '{{injected}}' } },
      dynamic: new Map([['$counter', () => String(++next)]]),
    });
    expect(resolve('{{$counter}},{{$counter}},{{counter}}')).toBe('1,2,{{injected}}');
  });

  it('rejects unknown dynamic variables in an unapproved Postman draft', () => {
    const { resolve } = createTemplateResolver({ profile: 'postman' });
    expect(() => resolve('{{$missing}}')).toThrow('unknown_dynamic_variable');
  });
});
