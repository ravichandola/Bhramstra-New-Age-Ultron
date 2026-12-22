// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { focusFromHash, pageFromHash } from './routes';

describe('routes focus mode', () => {
  it('parses focus=1 on workbench routes without affecting page matching', () => {
    const known = [{ id: 'overview' as const }, { id: 'workbench' as const }];
    expect(pageFromHash(known, '#/workbench?focus=1')).toBe('workbench');
    expect(focusFromHash('#/workbench?focus=1')).toBe(true);
    expect(focusFromHash('#/workbench?focus=0')).toBe(false);
    expect(focusFromHash('#/workbench')).toBe(false);
  });
});
