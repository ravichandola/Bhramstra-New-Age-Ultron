/** Fetches the official Node binary for a target, verified against Node's published checksums. Cached. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expectedHash, sha256 } from './checksums.mjs';
import { NODE_VERSION } from './targets.mjs';

const DIST = `https://nodejs.org/dist/v${NODE_VERSION}`;

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function nodeBinary(target, cacheDir) {
  const archive = target.nodeArchive(NODE_VERSION);
  const folder = archive.replace(/\.(tar\.gz|zip)$/, '');
  const binary = join(cacheDir, folder, target.nodeFileName);
  if (existsSync(binary)) return binary;

  mkdirSync(join(cacheDir, folder), { recursive: true });
  const work = mkdtempSync(join(cacheDir, 'download-'));
  try {
    const file = join(work, archive);
    writeFileSync(file, await download(`${DIST}/${archive}`));
    const sums = (await download(`${DIST}/SHASUMS256.txt`)).toString('utf8');
    if (sha256(file) !== expectedHash(sums, archive)) throw new Error(`Checksum mismatch for ${archive}.`);

    const member = `${folder}/${target.nodePath}`;
    // GNU tar cannot read a zip, so use unzip; the tar that ships with Windows reads both.
    if (process.platform === 'win32') execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', file, '-C', work, member]);
    else if (archive.endsWith('.zip')) execFileSync('unzip', ['-q', file, member, '-d', work]);
    else execFileSync('tar', ['-xzf', file, '-C', work, member]);
    copyFileSync(join(work, member), `${binary}.part`);
    renameSync(`${binary}.part`, binary);
    return binary;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
