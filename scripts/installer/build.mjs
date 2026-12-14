/**
 * Builds the companion release files into release/:
 *   bhramastra-companion-<target>.tar.gz, SHA256SUMS, install.sh, install.ps1
 *
 * Usage: node scripts/installer/build.mjs [target...]   (default: every target)
 * BHRAMASTRA_RELEASE_URL sets the address the install scripts download from.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sha256 } from './checksums.mjs';
import { nodeBinary } from './nodeRuntime.mjs';
import { assemblePayload, installDependencies } from './payload.mjs';
import { archiveName, TARGETS } from './targets.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(rootDir, 'release');
const workDir = join(rootDir, '.installer-tmp');
const releaseUrl = (process.env.BHRAMASTRA_RELEASE_URL || readFileSync(join(rootDir, 'packaging', 'release-url.txt'), 'utf8')).trim().replace(/\/$/, '');

const wanted = process.argv.slice(2);
const targets = wanted.length ? TARGETS.filter((t) => wanted.includes(t.id)) : TARGETS;
if (targets.length === 0 || (wanted.length && targets.length !== wanted.length)) {
  throw new Error(`Unknown target. Choose from: ${TARGETS.map((t) => t.id).join(', ')}`);
}

execFileSync('pnpm', ['run', 'build:server'], { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' });

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const dependenciesDir = join(workDir, 'dependencies');
rmSync(dependenciesDir, { recursive: true, force: true });
installDependencies(rootDir, dependenciesDir);

const sums = [];
for (const target of targets) {
  const payloadDir = join(workDir, 'payload', target.id);
  assemblePayload({ rootDir, dependenciesDir, nodeBinaryPath: await nodeBinary(target, join(workDir, 'node')), target, outDir: payloadDir });
  const archive = join(outDir, archiveName(target.id));
  // COPYFILE_DISABLE stops macOS tar adding its ._ metadata files.
  // On Windows a Git Bash tar would read "C:" as a remote host, so name the system one.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-czf', archive, '-C', payloadDir, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  sums.push(`${sha256(archive)}  ${archiveName(target.id)}`);
  console.log(`Built ${archive}`);
}

writeFileSync(join(outDir, 'SHA256SUMS'), `${sums.join('\n')}\n`);
for (const script of ['install.sh', 'install.ps1']) {
  writeFileSync(join(outDir, script), readFileSync(join(rootDir, 'packaging', script), 'utf8').replaceAll('__RELEASE_URL__', releaseUrl));
}
console.log(`Release files are in ${outDir}. Install scripts download from ${releaseUrl}`);
