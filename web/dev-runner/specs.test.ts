// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countTests, listSpecs } from './specs';

describe('countTests', () => {
  it('counts test( lines, not describe, extend or step', () => {
    const source = [
      "import { test } from '../fixtures';",
      "test.describe('x', () => {",
      "  test('@positive one', async () => {",
      "    await test.step('a', async () => {});",
      '  });',
      "  test('@negative two', async () => {});",
      '});',
      "const t = base.extend({}); // test( in a comment is not at a line start",
    ].join('\n');
    expect(countTests(source)).toBe(2);
    expect(countTests('')).toBe(0);
  });
});

describe('listSpecs', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fr-specs-'));
    mkdirSync(join(dir, 'admin'));
    mkdirSync(join(dir, 'cross'));
    mkdirSync(join(dir, 'support'));
    writeFileSync(join(dir, 'admin/members.spec.ts'), "test('a', () => {});\ntest('b', () => {});\n");
    writeFileSync(join(dir, 'admin/ci-tokens.spec.ts'), "test('a', () => {});\n");
    writeFileSync(join(dir, 'admin/helpers.ts'), '');
    writeFileSync(join(dir, 'admin/Bad Name.spec.ts'), "test('a', () => {});\n");
    writeFileSync(join(dir, 'cross/team.spec.ts'), '');
    writeFileSync(join(dir, 'support/data.spec.ts'), "test('a', () => {});\n");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lists the spec files of each area with a label and a test count, and nothing else', async () => {
    expect(await listSpecs(dir)).toEqual([
      { path: 'admin/ci-tokens.spec.ts', area: 'admin', label: 'CI tokens', tests: 1 },
      { path: 'admin/members.spec.ts', area: 'admin', label: 'Members', tests: 2 },
      { path: 'cross/team.spec.ts', area: 'cross', label: 'Team', tests: 0 },
    ]);
  });

  it('is empty when the suite folder is missing', async () => {
    expect(await listSpecs(join(dir, 'nope'))).toEqual([]);
  });

  it('finds the real suite', async () => {
    const specs = await listSpecs(resolve(import.meta.dirname, '../../tests/functional-regression'));
    expect(specs.length).toBeGreaterThan(10);
    expect(specs.reduce((n, s) => n + s.tests, 0)).toBeGreaterThan(50);
  });
});
