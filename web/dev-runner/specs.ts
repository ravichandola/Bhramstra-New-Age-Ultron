import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FUNCTIONAL_AREAS, SPEC_PATH, specLabel, type FunctionalSpec } from '../src/domain/functionalTests';

/** How many tests a spec file declares: lines that start with `test(`. */
export function countTests(source: string): number {
  return source.match(/^\s*test\(/gm)?.length ?? 0;
}

/** The spec files of the suite, read from disk on each call so a new spec shows without a restart. */
export async function listSpecs(suiteDir: string): Promise<FunctionalSpec[]> {
  const specs: FunctionalSpec[] = [];
  for (const area of FUNCTIONAL_AREAS) {
    const names = await readdir(join(suiteDir, area)).catch(() => [] as string[]);
    for (const name of names.sort()) {
      const path = `${area}/${name}`;
      if (!SPEC_PATH.test(path)) continue;
      const source = await readFile(join(suiteDir, path), 'utf8');
      specs.push({ path, area, label: specLabel(path), tests: countTests(source) });
    }
  }
  return specs;
}
