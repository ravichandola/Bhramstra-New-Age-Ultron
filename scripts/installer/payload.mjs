/** Lays out the folder that gets installed: Node, the built companion, Playwright and the PDF reader. */
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const SERVER_FILES = ['companion.mjs', 'nativeHost.mjs', 'install.mjs'];

/**
 * Playwright and its runner, at the version the repository uses. It is plain JavaScript, so one install
 * serves every target; optional (platform specific) packages are left out.
 */
export function installDependencies(rootDir, dir) {
  const require = createRequire(join(rootDir, 'package.json'));
  const version = require('playwright/package.json').version;
  // Generated PDF checks import it, and the companion reports `pdf-checks` only when it resolves.
  const pdfjs = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')).dependencies['pdfjs-dist'];
  // The Computer runner of the API Workbench sends with undici; the companion bundle keeps it as an import.
  const undici = JSON.parse(readFileSync(join(rootDir, 'packages/api-node/package.json'), 'utf8')).dependencies.undici;
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: 'bhramastra-companion', private: true, type: 'module', dependencies: { playwright: version, '@playwright/test': version, 'pdfjs-dist': pdfjs, undici } }, null, 2)}\n`
  );
  execFileSync('npm', ['install', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: dir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

export function assemblePayload({ rootDir, dependenciesDir, nodeBinaryPath, target, outDir }) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'server'), { recursive: true });
  cpSync(dependenciesDir, outDir, { recursive: true, verbatimSymlinks: true });
  // .bin holds links made for the building machine only.
  rmSync(join(outDir, 'node_modules', '.bin'), { recursive: true, force: true });
  for (const file of SERVER_FILES) cpSync(join(rootDir, 'dist-server', file), join(outDir, 'server', file));
  cpSync(nodeBinaryPath, join(outDir, target.nodeFileName));
  chmodSync(join(outDir, target.nodeFileName), 0o755);
  writeFileSync(join(outDir, 'VERSION'), `${JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')).version}\n`);
}
