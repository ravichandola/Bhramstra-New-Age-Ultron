// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { preProcessFile } from 'typescript';
import { expect, it } from 'vitest';

it('keeps the Workbench contracts runtime independent of application code', () => {
  const root = import.meta.dirname;
  const manifest = JSON.parse(readFileSync(resolve(root, '../package.json'), 'utf8'));
  expect(Object.keys(manifest.dependencies ?? {})).toEqual(['zod']);

  const paths = readdirSync(root, { encoding: 'utf8', recursive: true })
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path));
  const invalidImports: string[] = [];

  for (const path of paths) {
    const file = resolve(root, path);
    const { importedFiles, referencedFiles } = preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName: specifier } of [...importedFiles, ...referencedFiles]) {
      if (specifier === 'zod') continue;
      const target = relative(root, resolve(dirname(file), specifier));
      if (!specifier.startsWith('.') || target.startsWith('..') || isAbsolute(target)) {
        invalidImports.push(`${path} → ${specifier}`);
      }
    }
  }

  expect(invalidImports).toEqual([]);
});
