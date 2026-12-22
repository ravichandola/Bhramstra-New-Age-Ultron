// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { preProcessFile } from 'typescript';
import { expect, it } from 'vitest';

it.each([
  ['api-contracts', 'zod'],
  ['api-core', '@bhramastra/api-contracts'],
])('keeps %s independent of application code', (name, dependency) => {
  const packageRoot = resolve(import.meta.dirname, '../..', name);
  const root = resolve(packageRoot, 'src');
  const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
  expect(Object.keys(manifest.dependencies ?? {})).toEqual([dependency]);

  const paths = readdirSync(root, { encoding: 'utf8', recursive: true })
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path));
  const invalidImports: string[] = [];

  for (const path of paths) {
    const file = resolve(root, path);
    const { importedFiles, referencedFiles } = preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName: specifier } of [...importedFiles, ...referencedFiles]) {
      if (specifier === dependency) continue;
      const target = relative(root, resolve(dirname(file), specifier));
      if (!specifier.startsWith('.') || target.startsWith('..') || isAbsolute(target)) {
        invalidImports.push(`${path} → ${specifier}`);
      }
    }
  }

  expect(invalidImports).toEqual([]);
});

it('lets only the companion server import api-node, and keeps undici out of api-core and api-contracts', () => {
  const repo = resolve(import.meta.dirname, '../../..');
  const offenders: string[] = [];
  const scan = (root: string, allowed: (path: string) => boolean) => {
    for (const path of readdirSync(root, { encoding: 'utf8', recursive: true })) {
      if (path.includes('node_modules') || !/\.tsx?$/.test(path) || allowed(path)) continue;
      const file = resolve(root, path);
      if (readFileSync(file, 'utf8').includes('@bhramastra/api-node')) offenders.push(relative(repo, file));
    }
  };
  scan(resolve(repo, 'packages'), (path) => path.startsWith('api-node/') || path === 'api-contracts/src/architecture.test.ts');
  scan(resolve(repo, 'src'), () => false);
  scan(resolve(repo, 'web/src'), () => false);
  expect(offenders).toEqual([]);

  const manifest = JSON.parse(readFileSync(resolve(repo, 'packages/api-node/package.json'), 'utf8'));
  expect(Object.keys(manifest.dependencies).sort()).toEqual(['@bhramastra/api-contracts', '@bhramastra/api-core', 'undici']);
  for (const name of ['api-contracts', 'api-core']) {
    const dependencies = JSON.parse(readFileSync(resolve(repo, 'packages', name, 'package.json'), 'utf8')).dependencies ?? {};
    expect(Object.keys(dependencies)).not.toContain('@bhramastra/api-node');
    expect(Object.keys(dependencies)).not.toContain('undici');
  }
});
