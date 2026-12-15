// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contentType, safeReportPath } from './reports';

const ID = '20261216T101530Z-abc123';
let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'fr-reports-')));
  mkdirSync(join(dir, ID, 'report', 'data'), { recursive: true });
  writeFileSync(join(dir, ID, 'report', 'index.html'), '<html>');
  writeFileSync(join(dir, ID, 'report', 'data', 'shot.png'), 'png');
  writeFileSync(join(dir, ID, 'run.json'), '{}');
  writeFileSync(join(dir, 'secret.txt'), 'secret');
  symlinkSync(join(dir, 'secret.txt'), join(dir, ID, 'report', 'escape.txt'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('safeReportPath', () => {
  it('finds index.html for an empty path and nested files', async () => {
    expect(await safeReportPath(dir, ID, '')).toBe(join(dir, ID, 'report', 'index.html'));
    expect(await safeReportPath(dir, ID, 'index.html')).toBe(join(dir, ID, 'report', 'index.html'));
    expect(await safeReportPath(dir, ID, 'data/shot.png')).toBe(join(dir, ID, 'report', 'data', 'shot.png'));
    expect(await safeReportPath(dir, ID, 'data%2Fshot.png')).toBe(join(dir, ID, 'report', 'data', 'shot.png'));
  });

  it.each([
    ['a parent folder', '../run.json'],
    ['an encoded parent folder', '%2e%2e/run.json'],
    ['an encoded slash and parent', '..%2frun.json'],
    ['deep parents', 'data/../../../secret.txt'],
    ['a backslash', '..\\run.json'],
    ['a NUL', 'index.html%00.png'],
    ['a dot segment', './index.html'],
    ['an empty segment', 'data//shot.png'],
    ['bad encoding', '%E0%A4%A'],
    ['a symlink out of the folder', 'escape.txt'],
    ['a folder', 'data'],
    ['a missing file', 'nope.html'],
  ])('refuses %s', async (_name, path) => {
    expect(await safeReportPath(dir, ID, path)).toBeNull();
  });

  it('refuses ids that are not run ids, and runs with no report', async () => {
    expect(await safeReportPath(dir, '..', 'secret.txt')).toBeNull();
    expect(await safeReportPath(dir, '20261216T101530Z-zzzzzz', '')).toBeNull();
  });
});

it('contentType uses a fixed list, and bytes for anything else', () => {
  expect(contentType('a/index.HTML')).toBe('text/html; charset=utf-8');
  expect(contentType('trace.zip')).toBe('application/zip');
  expect(contentType('video.webm')).toBe('video/webm');
  expect(contentType('evil.exe')).toBe('application/octet-stream');
  expect(contentType('noext')).toBe('application/octet-stream');
});
