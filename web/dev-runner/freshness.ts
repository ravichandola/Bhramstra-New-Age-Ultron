import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** What the e2e extension build is made from. A file newer than the build means it is stale. */
export const BUILD_SOURCES = ['src', 'packages/ui/src', 'public', 'wxt.config.ts', 'package.json'];
export const BUILD_MANIFEST = '.output/chrome-mv3-e2e/manifest.json';

/**
 * Whether a run must build the extension. Admin-only runs never wait for a build; a missing build is left to
 * scripts/functional.mjs, which builds when the manifest is missing even with --skip-build.
 */
export function needsBuild(input: { specs: readonly string[]; rebuild: boolean; manifestTime: number | null; newestSource: number }): boolean {
  const usesExtension = input.specs.length === 0 || input.specs.some((s) => !s.startsWith('admin/'));
  if (!usesExtension) return false;
  if (input.rebuild || input.manifestTime === null) return true;
  return input.newestSource > input.manifestTime;
}

/** The newest modification time under the given paths (files or folders), skipping unreadable ones. */
export async function newestTime(root: string, paths: readonly string[] = BUILD_SOURCES): Promise<number> {
  let newest = 0;
  async function walk(path: string): Promise<void> {
    const info = await stat(path).catch(() => null);
    if (!info) return;
    if (!info.isDirectory()) {
      newest = Math.max(newest, info.mtimeMs);
      return;
    }
    const entries = await readdir(path).catch(() => [] as string[]);
    await Promise.all(entries.filter((e) => e !== 'node_modules' && !e.startsWith('.')).map((e) => walk(join(path, e))));
  }
  await Promise.all(paths.map((p) => walk(join(root, p))));
  return newest;
}

export async function fileTime(path: string): Promise<number | null> {
  return (await stat(path).catch(() => null))?.mtimeMs ?? null;
}
