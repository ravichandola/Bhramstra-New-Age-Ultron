import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * A short fingerprint of a built file. The companion reports the fingerprint of its own file and the native
 * host computes the one of the file on disk, so a companion left running after a rebuild is recognised as stale.
 */
export function fileBuildId(path: string): string {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 12);
  } catch {
    return 'unknown';
  }
}
