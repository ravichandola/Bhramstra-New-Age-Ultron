/** SHA-256 files in the `<hash>  <name>` form that Node publishes and the bootstrap scripts read. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

export function expectedHash(sumsText, name) {
  for (const line of sumsText.split('\n')) {
    const [hash, file] = line.trim().split(/\s+/);
    if (file === name && /^[0-9a-f]{64}$/.test(hash)) return hash;
  }
  throw new Error(`No checksum is listed for ${name}.`);
}
