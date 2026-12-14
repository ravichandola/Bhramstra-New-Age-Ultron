/** Builds the Chrome Web Store zip and refuses to leave one behind that would be rejected or broken. */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bundleProblems, manifestProblems } from './checks.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const buildDir = join(rootDir, '.output', 'chrome-mv3');
const { version } = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));

execFileSync('pnpm', ['exec', 'wxt', 'zip'], { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' });

const scripts = readdirSync(buildDir, { recursive: true })
  .map((file) => join(buildDir, String(file)))
  .filter((file) => file.endsWith('.js') && statSync(file).isFile());
const bundle = scripts.map((file) => readFileSync(file, 'utf8')).join('\n');
const problems = [
  ...manifestProblems(JSON.parse(readFileSync(join(buildDir, 'manifest.json'), 'utf8')), { version, hasFile: (file) => existsSync(join(buildDir, file)) }),
  ...bundleProblems(bundle),
];

if (problems.length) {
  console.error(`Do not upload this package:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
if (!bundle.includes('.supabase.co')) console.warn('Note: built without Supabase values, so this package has no sign-in or team features.');
console.log(`Ready to upload: .output/bhramastra-${version}-chrome.zip`);
