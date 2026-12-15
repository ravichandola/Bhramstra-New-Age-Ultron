#!/usr/bin/env node
// Quality gate for one change: picks the checks the changed files need, runs them fastest first, and stops at the
// first failure. It also names changed source files that have no unit test.
//
//   pnpm verify                 checks for the files changed against origin/main (committed, staged, unstaged, new)
//   pnpm verify --full          every check, both builds included (what CI runs)
//   pnpm verify --dry-run       print the plan and the untested files, run nothing
//   pnpm verify --base <ref>    compare against another branch or commit
//   pnpm verify --strict-tests  fail when a changed source file has no unit test
//
// The Claude feature workflow (.claude/skills/feature-workflow) runs this in its Verify stage. Plain Node with no
// dependencies, like scripts/check-design-tokens.mjs; the logic is exported so scripts/agentic/verify.test.ts can
// cover it without running pnpm.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Every check, in the order they run: fast and cheap first, so a failure is reported as early as possible. */
export const CHECKS = {
  lintWorkflow: { label: 'Agent workflow files', command: ['pnpm', 'lint:workflow'] },
  lintDesign: { label: 'Design tokens', command: ['pnpm', 'lint:design'] },
  typecheck: { label: 'Typecheck', command: ['pnpm', 'typecheck'] },
  test: { label: 'Unit tests', command: ['pnpm', 'test'] },
  build: { label: 'Extension build', command: ['pnpm', 'build'] },
  adminBuild: { label: 'Admin Console build', command: ['pnpm', 'admin:build'] },
};

export const CHECK_ORDER = Object.keys(CHECKS);

/** Paths that change nothing that runs: documentation and repository metadata. */
const NO_CHECKS = [/^docs\//, /^\.github\//, /^LICENSE/, /\.md$/];
/** Files scanned by pnpm lint:design. */
const DESIGN_SCOPE = [/^src\//, /^web\/src\//, /^packages\/ui\//];
/** Files that end up in the extension bundle. */
const EXTENSION_BUILD = [/^src\//, /^public\//, /^packages\//, /^wxt\.config\.ts$/, /^package\.json$/, /^pnpm-lock\.yaml$/, /^tsconfig\.json$/];
/** Files that end up in the Admin Console bundle. */
const ADMIN_BUILD = [/^web\//, /^packages\//, /^src\/shared\//, /^package\.json$/, /^pnpm-lock\.yaml$/];

const matches = (patterns, file) => patterns.some((p) => p.test(file));

/** Normalises a path from git to forward slashes with no leading ./ */
export function normalise(file) {
  return file.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Decides which checks a set of changed files needs. Files under .claude/ (agents, skills, settings) need only the
 * workflow lint; docs need nothing; any other file needs the unit tests and the typecheck, and the builds when it
 * ends up in a bundle. A file the rules do not know about still gets tests and typecheck: unknown means check.
 */
export function planChecks(files, { full = false } = {}) {
  if (full) return [...CHECK_ORDER];
  const needed = new Set();
  for (const raw of files) {
    const file = normalise(raw);
    if (file.startsWith('.claude/') || file === 'CLAUDE.md') {
      needed.add('lintWorkflow');
      continue;
    }
    if (file.startsWith('scripts/agentic/')) needed.add('lintWorkflow');
    if (matches(NO_CHECKS, file)) continue;
    needed.add('test');
    needed.add('typecheck');
    if (matches(DESIGN_SCOPE, file)) needed.add('lintDesign');
    if (matches(EXTENSION_BUILD, file)) needed.add('build');
    if (matches(ADMIN_BUILD, file)) needed.add('adminBuild');
  }
  return CHECK_ORDER.filter((key) => needed.has(key));
}

const SOURCE = /^(src|web\/src|server|scripts|supabase\/functions|packages\/[^/]+\/src)\/.+\.(ts|tsx|mjs)$/;
const NOT_UNIT_TESTED = /(\.test|\.spec|\.stories)\.(ts|tsx)$|\.d\.ts$|(^|\/)(__tests__|__mocks__|test|tests|fixtures|generated|types)\//;
const TEST_FILE = /\.(test|spec)\.(ts|tsx)$/;

/** foo.ts, foo.tsx, foo.mjs, foo.test.ts and foo.spec.tsx all have the stem "foo". */
const stem = (file) => path.posix.basename(file).replace(/(\.(test|spec))?\.(ts|tsx|mjs)$/, '');

/** True for a changed file that is code and is expected to have a unit test. */
export function isTestableSource(file) {
  const f = normalise(file);
  if (!SOURCE.test(f) || NOT_UNIT_TESTED.test(f)) return false;
  const name = path.posix.basename(f);
  return name !== 'types.ts' && name !== 'index.ts' && !name.endsWith('.config.ts');
}

/** Test files that would cover a source file, next to it or in a sibling __tests__ folder. */
export function testCandidates(file) {
  const f = normalise(file);
  const dir = path.posix.dirname(f);
  const base = stem(f);
  const names = [`${base}.test.ts`, `${base}.test.tsx`];
  return [...names.map((n) => path.posix.join(dir, n)), ...names.map((n) => path.posix.join(dir, '__tests__', n))];
}

/**
 * Changed source files with no unit test: none changed in this diff with the same name, and none on disk next to it
 * or in its __tests__ folder. A warning, not proof: a file can be covered by a test with another name.
 */
export function findUntestedChanges(files, exists) {
  const changed = files.map(normalise);
  const changedTestStems = new Set(changed.filter((f) => TEST_FILE.test(f)).map(stem));
  return changed.filter(isTestableSource).filter((file) => {
    if (changedTestStems.has(stem(file))) return false;
    return !testCandidates(file).some((candidate) => exists(candidate));
  });
}

export function parseArgs(argv) {
  const options = { full: false, dryRun: false, strictTests: false, base: 'origin/main' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--full') options.full = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--strict-tests') options.strictTests = true;
    else if (arg === '--base') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error('--base needs a branch or commit, for example --base main');
      options.base = value;
      i += 1;
    } else throw new Error(`Unknown option ${arg}. Use --full, --dry-run, --strict-tests or --base <ref>.`);
  }
  return options;
}

/**
 * Files changed on this branch since it left base, plus uncommitted and new files. `git` runs one git command and
 * returns its output, or null when it fails; injected so tests need no repository.
 */
export function changedFiles(base, git) {
  const lists = [
    git(['diff', '--name-only', '--diff-filter=d', `${base}...HEAD`]),
    git(['diff', '--name-only', '--diff-filter=d', 'HEAD']),
    git(['ls-files', '--others', '--exclude-standard']),
  ];
  if (lists[0] === null) throw new Error(`Cannot compare with ${base}. Run git fetch origin, or pass --base <ref>.`);
  const all = lists.flatMap((out) => (out ?? '').split('\n')).map((l) => l.trim()).filter(Boolean).map(normalise);
  return [...new Set(all)].sort();
}

/** Runs checks in order and stops at the first that fails. `run` returns the exit code of one command. */
export function runChecks(keys, run, now = () => Date.now()) {
  const results = [];
  for (const key of keys) {
    const check = CHECKS[key];
    const started = now();
    const code = run(check.command);
    results.push({ key, label: check.label, ok: code === 0, seconds: Math.round((now() - started) / 100) / 10 });
    if (code !== 0) break;
  }
  return results;
}

export function formatSummary({ files, keys, results, untested, strictTests }) {
  const lines = [`Changed files: ${files.length}`];
  if (!keys.length) lines.push('Checks: none needed (docs or metadata only).');
  else {
    lines.push('Checks:');
    for (const key of keys) {
      const result = results?.find((r) => r.key === key);
      const status = !results ? 'planned' : !result ? 'skipped (an earlier check failed)' : result.ok ? `passed in ${result.seconds}s` : `FAILED after ${result.seconds}s`;
      lines.push(`  ${CHECKS[key].label.padEnd(22)} ${status}`);
    }
  }
  if (untested.length) {
    lines.push(`${strictTests ? 'Error' : 'Warning'}: changed source files with no unit test next to them:`);
    for (const file of untested) lines.push(`  ${file}`);
    lines.push('  Add a test (see .claude/skills/feature-workflow/references/testing-standards.md), or say in the PR why none is needed.');
  }
  return lines.join('\n');
}

/** Exit code for the whole run: a failed check, or an untested file under --strict-tests. */
export function exitCode({ results, untested, strictTests }) {
  if (results.some((r) => !r.ok)) return 1;
  if (strictTests && untested.length) return 1;
  return 0;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  const git = (args) => {
    const r = spawnSync('git', args, { encoding: 'utf8' });
    return r.status === 0 ? r.stdout : null;
  };
  let files;
  try {
    files = changedFiles(options.base, git);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  const keys = planChecks(files, options);
  const untested = findUntestedChanges(files, (f) => existsSync(f));

  if (options.dryRun) {
    console.log(formatSummary({ files, keys, untested, strictTests: options.strictTests }));
    return;
  }

  const results = runChecks(keys, ([cmd, ...args]) => {
    console.log(`\n▶ ${[cmd, ...args].join(' ')}`);
    return spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' }).status ?? 1;
  });
  console.log(`\n${formatSummary({ files, keys, results, untested, strictTests: options.strictTests })}`);
  process.exit(exitCode({ results, untested, strictTests: options.strictTests }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
