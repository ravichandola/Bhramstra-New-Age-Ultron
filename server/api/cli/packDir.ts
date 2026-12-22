import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { PackFiles } from '@bhramastra/api-core';

const folders = ['requests', 'suites', 'environments', 'data'];

/** Reads the files of a pack folder (pack.json and the four folders, one level deep) into path to text. */
export function readPackDir(dir: string): PackFiles {
  const files: PackFiles = {};
  const manifest = join(dir, 'pack.json');
  if (!statSync(manifest, { throwIfNoEntry: false })?.isFile()) throw new Error(`There is no pack.json in ${dir}.`);
  files['pack.json'] = readFileSync(manifest, 'utf8');
  for (const folder of folders) {
    const path = join(dir, folder);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) continue;
    for (const name of readdirSync(path).sort()) {
      if (/\.(json|csv)$/.test(name)) files[`${folder}/${name}`] = readFileSync(join(path, name), 'utf8');
    }
  }
  return files;
}
