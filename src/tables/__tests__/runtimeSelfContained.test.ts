// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tableRuntime } from '../runtime';

describe('tableRuntime source', () => {
  const source = tableRuntime.toString();
  it('is one function with no import, require or __name helper', () => {
    expect(source.startsWith('function tableRuntime')).toBe(true);
    expect(source).not.toMatch(/\bimport\b|\brequire\s*\(|__name|__vite|__vi_import|\bexports\./);
  });
  it('the file has only type imports and no hard-coded colour', () => {
    const file = readFileSync(new URL('../runtime.ts', import.meta.url), 'utf8');
    expect(file.match(/^import .*$/gm)).toEqual(["import type { Cmp, ColumnRef, RowRef, TableMatch, TableSpec } from './types';"]);
    expect(file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
  it('can be rebuilt from its own text', () => {
    const rebuilt = new Function(`return (${source})`)() as typeof tableRuntime;
    expect(Object.keys(rebuilt())).toEqual(['readTable', 'evaluate', 'run', 'runAsync', 'tablesWithColumns']);
  });
});
