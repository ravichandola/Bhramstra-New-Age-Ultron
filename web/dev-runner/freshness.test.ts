// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileTime, needsBuild, newestTime } from './freshness';

describe('needsBuild', () => {
  const base = { specs: ['extension/record.spec.ts'], rebuild: false, manifestTime: 100, newestSource: 50 };

  it('never builds for admin specs only, even when asked or stale', () => {
    expect(needsBuild({ ...base, specs: ['admin/members.spec.ts', 'admin/auth.spec.ts'], rebuild: true, newestSource: 500 })).toBe(false);
  });

  it('skips the build when it is newer than the source', () => {
    expect(needsBuild(base)).toBe(false);
  });

  it.each([
    ['the source is newer', { newestSource: 150 }],
    ['rebuild is asked', { rebuild: true }],
    ['there is no build', { manifestTime: null }],
    ['every spec is chosen and the source is newer', { specs: [], newestSource: 150 }],
    ['a cross spec is chosen and the source is newer', { specs: ['admin/a.spec.ts', 'cross/team.spec.ts'], newestSource: 150 }],
  ])('builds when %s', (_name, over) => {
    expect(needsBuild({ ...base, ...over })).toBe(true);
  });
});

describe('newestTime', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fr-fresh-'));
    mkdirSync(join(dir, 'src/deep'), { recursive: true });
    mkdirSync(join(dir, 'src/node_modules'));
    mkdirSync(join(dir, 'src/.cache'));
    writeFileSync(join(dir, 'src/a.ts'), '');
    writeFileSync(join(dir, 'src/deep/b.ts'), '');
    writeFileSync(join(dir, 'src/node_modules/x.js'), '');
    writeFileSync(join(dir, 'src/.cache/y'), '');
    writeFileSync(join(dir, 'package.json'), '');
    const t = (s: number) => new Date(s * 1000);
    utimesSync(join(dir, 'src/a.ts'), t(1000), t(1000));
    utimesSync(join(dir, 'src/deep/b.ts'), t(2000), t(2000));
    utimesSync(join(dir, 'src/node_modules/x.js'), t(9000), t(9000));
    utimesSync(join(dir, 'src/.cache/y'), t(9000), t(9000));
    utimesSync(join(dir, 'package.json'), t(1500), t(1500));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('finds the newest file in folders and files, skipping node_modules, dot folders and missing paths', async () => {
    expect(await newestTime(dir, ['src', 'package.json', 'missing'])).toBe(2_000_000);
    expect(await newestTime(dir, ['package.json'])).toBe(1_500_000);
    expect(await newestTime(dir, [])).toBe(0);
  });

  it('fileTime is null for a missing file', async () => {
    expect(await fileTime(join(dir, 'nope'))).toBeNull();
    expect(await fileTime(join(dir, 'package.json'))).toBe(1_500_000);
  });
});
