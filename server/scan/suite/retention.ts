import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const KEEP_RUNS = 10;
export const KEEP_DAYS = 7;
const RUN_FOLDER_RE = /^[A-Za-z0-9-]{8,64}$/;

export interface PruneOptions {
  keep?: number;
  maxAgeMs?: number;
  now?: number;
  /** Folders that must stay (the run in progress). */
  protect?: readonly string[];
}

/**
 * Keep the newest `keep` run folders and none older than `maxAgeMs`. Only folders that look like run ids
 * are touched, so nothing else in the folder can be deleted by mistake. Returns the names removed.
 */
export function pruneRunFolders(runsDir: string, opts: PruneOptions = {}): string[] {
  const keep = opts.keep ?? KEEP_RUNS;
  const maxAge = opts.maxAgeMs ?? KEEP_DAYS * 24 * 3_600_000;
  const now = opts.now ?? Date.now();
  let names: string[];
  try {
    names = readdirSync(runsDir);
  } catch {
    return [];
  }
  const folders = names
    .filter((n) => RUN_FOLDER_RE.test(n))
    .flatMap((name) => {
      try {
        const st = statSync(join(runsDir, name));
        return st.isDirectory() ? [{ name, time: st.mtimeMs }] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.time - a.time);
  const removed: string[] = [];
  folders.forEach((f, index) => {
    if (opts.protect?.includes(f.name)) return;
    if (index >= keep || now - f.time >= maxAge) {
      rmSync(join(runsDir, f.name), { recursive: true, force: true });
      removed.push(f.name);
    }
  });
  return removed;
}
