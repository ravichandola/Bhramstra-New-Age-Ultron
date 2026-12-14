// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const bundle = join(root, 'supabase/functions/_shared/expandBlocks.js');

describe('the block expansion the ci-suites function runs', () => {
  it('is built from the current src/blocks/expand.ts (run `pnpm functions:build` after changing it)', () => {
    const built = execFileSync(
      join(root, 'node_modules/.bin/esbuild'),
      ['src/blocks/expand.ts', '--bundle', '--format=esm', '--platform=neutral', '--log-level=error'],
      { cwd: root, encoding: 'utf8' },
    );
    expect(readFileSync(bundle, 'utf8')).toBe(built);
  });
});
