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
