#!/usr/bin/env node
// Runs the functional regression suite (tests/functional-regression) on demand. Never run in CI.
//
//   pnpm test:functional                       everything
//   pnpm test:functional --project admin       one area: admin, extension or cross
//   pnpm test:functional --grep @negative      only negative cases (or @positive)
//   pnpm test:functional --skip-build          reuse .output/chrome-mv3-e2e from an earlier run
//   HEADED=1 pnpm test:functional              watch the browsers
//
// Steps: refuse to run in CI, write .env.e2e from the local Supabase (scripts/e2e-env.mjs refuses anything that is
// not localhost), build the extension in mode e2e, then run Playwright with the suite's config. Any other
// argument is passed to Playwright.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = 'tests/functional-regression/playwright.config.ts';

/** Splits our own flags from the ones passed through to Playwright. */
export function parseArgs(argv) {
  const skipBuild = argv.includes('--skip-build');
  return { skipBuild, playwrightArgs: argv.filter((a) => a !== '--skip-build') };
}

function run(cmd, args, env = process.env) {
  const result = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', env, shell: process.platform === 'win32' });
  return result.status ?? 1;
}

function main() {
  if (process.env.CI) {
    console.error('The functional regression suite does not run in CI. Run it on your machine.');
    process.exit(1);
  }
  const { skipBuild, playwrightArgs } = parseArgs(process.argv.slice(2));

  if (run('node', ['scripts/e2e-env.mjs']) !== 0) process.exit(1);
  if (skipBuild && existsSync(path.join(root, '.output/chrome-mv3-e2e/manifest.json'))) {
    console.log('Reusing .output/chrome-mv3-e2e (--skip-build).');
  } else if (run('pnpm', ['exec', 'wxt', 'build', '--mode', 'e2e']) !== 0) {
    process.exit(1);
  }

  const env = { ...process.env, BHRAMASTRA_FUNCTIONAL: '1' };
  process.exit(run('pnpm', ['exec', 'playwright', 'test', '-c', CONFIG, ...playwrightArgs], env));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
