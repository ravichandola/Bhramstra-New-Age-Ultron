// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  CHECK_ORDER,
  changedFiles,
  exitCode,
  findUntestedChanges,
  formatSummary,
  isTestableSource,
  normalise,
  parseArgs,
  planChecks,
  runChecks,
  testCandidates,
} from './verify.mjs';

interface Result {
  key: string;
  label: string;
  ok: boolean;
  seconds: number;
}

describe('planChecks', () => {
  it('needs nothing for documentation and repository metadata', () => {
    expect(planChecks(['docs/install.md', 'README.md', '.github/workflows/ci.yml'])).toEqual([]);
  });

  it('needs only the workflow lint for Claude files, CLAUDE.md included', () => {
    expect(planChecks(['.claude/agents/architect.md', '.claude/settings.json', 'CLAUDE.md'])).toEqual(['lintWorkflow']);
  });

  it('runs design lint, typecheck, tests and the extension build for extension code', () => {
    expect(planChecks(['src/store/useSessionStore.ts'])).toEqual(['lintDesign', 'typecheck', 'test', 'build']);
  });

  it('runs the Admin Console build, not the extension build, for console code', () => {
    expect(planChecks(['web/src/pages/Members.tsx'])).toEqual(['lintDesign', 'typecheck', 'test', 'adminBuild']);
  });

  it('builds both bundles for code they share', () => {
    expect(planChecks(['src/shared/featureCatalog.ts'])).toEqual(['lintDesign', 'typecheck', 'test', 'build', 'adminBuild']);
    expect(planChecks(['packages/ui/src/Button.tsx'])).toContain('adminBuild');
    expect(planChecks(['pnpm-lock.yaml'])).toEqual(['typecheck', 'test', 'build', 'adminBuild']);
  });

  it('runs tests and typecheck, and no build, for server code and database migrations', () => {
    expect(planChecks(['server/scan/companion.ts'])).toEqual(['typecheck', 'test']);
    expect(planChecks(['supabase/migrations/20270101_x.sql'])).toEqual(['typecheck', 'test']);
  });

  it('lints the workflow too when the workflow scripts change', () => {
    expect(planChecks(['scripts/agentic/verify.mjs'])).toEqual(['lintWorkflow', 'typecheck', 'test']);
  });

  it('checks an unknown file rather than skipping it', () => {
    expect(planChecks(['some/new/thing.yaml'])).toEqual(['typecheck', 'test']);
  });

  it('merges the needs of many files into one ordered list without repeats', () => {
    const keys = planChecks(['docs/a.md', 'web/src/a.tsx', 'src/a.ts', '.claude/agents/x.md']);
    expect(keys).toEqual(CHECK_ORDER);
  });

  it('runs every check with --full, even for no files', () => {
    expect(planChecks([], { full: true })).toEqual(CHECK_ORDER);
  });

  it('accepts Windows separators and a leading ./', () => {
    expect(normalise('.\\src\\a.ts')).toBe('src/a.ts');
    expect(planChecks(['.\\docs\\a.md'])).toEqual([]);
  });
});

describe('isTestableSource', () => {
  it('accepts code in the source folders', () => {
    expect(isTestableSource('src/services/exportService.ts')).toBe(true);
    expect(isTestableSource('web/src/pages/Members.tsx')).toBe(true);
    expect(isTestableSource('server/scan/companion.ts')).toBe(true);
    expect(isTestableSource('scripts/agentic/verify.mjs')).toBe(true);
    expect(isTestableSource('packages/ui/src/Button.tsx')).toBe(true);
  });

  it('skips tests, declarations, fixtures, barrels, types and config', () => {
    for (const file of [
      'src/a.test.ts',
      'src/a.spec.tsx',
      'src/__tests__/helper.ts',
      'src/test/setup.ts',
      'src/env.d.ts',
      'src/types/session.ts',
      'src/scan/types.ts',
      'src/scan/index.ts',
      'web/vite.config.ts',
      'docs/a.md',
      'e2e/sign-in.spec.ts',
    ]) {
      expect(isTestableSource(file), file).toBe(false);
    }
  });
});

describe('testCandidates', () => {
  it('lists .test.ts and .test.tsx next to the file and in __tests__', () => {
    expect(testCandidates('src/a/b.tsx')).toEqual(['src/a/b.test.ts', 'src/a/b.test.tsx', 'src/a/__tests__/b.test.ts', 'src/a/__tests__/b.test.tsx']);
  });

  it('maps a .mjs script to a .test.ts file', () => {
    expect(testCandidates('scripts/x.mjs')[0]).toBe('scripts/x.test.ts');
  });
});

describe('findUntestedChanges', () => {
  const none = () => false;

  it('names a changed source file with no test', () => {
    expect(findUntestedChanges(['src/a/b.ts'], none)).toEqual(['src/a/b.ts']);
  });

  it('counts a test changed in the same diff, wherever it lives', () => {
    expect(findUntestedChanges(['src/a/b.ts', 'src/other/__tests__/b.test.tsx'], none)).toEqual([]);
  });

  it('counts a test already on disk next to the file or in __tests__', () => {
    expect(findUntestedChanges(['src/a/b.ts'], (f) => f === 'src/a/b.test.ts')).toEqual([]);
    expect(findUntestedChanges(['src/a/c.tsx'], (f) => f === 'src/a/__tests__/c.test.tsx')).toEqual([]);
  });

  it('ignores files that are not expected to have a unit test', () => {
    expect(findUntestedChanges(['docs/a.md', 'src/types/x.ts', 'src/a.test.ts'], none)).toEqual([]);
  });
});

describe('parseArgs', () => {
  it('defaults to origin/main and a normal run', () => {
    expect(parseArgs([])).toEqual({ full: false, dryRun: false, strictTests: false, base: 'origin/main' });
  });

  it('reads every flag', () => {
    expect(parseArgs(['--full', '--dry-run', '--strict-tests', '--base', 'main'])).toEqual({ full: true, dryRun: true, strictTests: true, base: 'main' });
  });

  it('refuses --base with no value and unknown flags', () => {
    expect(() => parseArgs(['--base'])).toThrow(/--base needs/);
    expect(() => parseArgs(['--base', '--full'])).toThrow(/--base needs/);
    expect(() => parseArgs(['--fast'])).toThrow(/Unknown option --fast/);
  });
});

describe('changedFiles', () => {
  it('joins branch, working tree and new files, without repeats or deletions', () => {
    const outputs: Record<string, string> = {
      'diff --name-only --diff-filter=d origin/main...HEAD': 'src/a.ts\nsrc/b.ts\n',
      'diff --name-only --diff-filter=d HEAD': 'src/b.ts\n',
      'ls-files --others --exclude-standard': 'src/new.ts\n',
    };
    const git = (args: string[]) => outputs[args.join(' ')] ?? null;
    expect(changedFiles('origin/main', git)).toEqual(['src/a.ts', 'src/b.ts', 'src/new.ts']);
  });

  it('explains what to do when the base cannot be found', () => {
    expect(() => changedFiles('origin/nope', () => null)).toThrow(/git fetch origin/);
  });

  it('tolerates a failing working-tree command once the base is known', () => {
    const git = (args: string[]) => (args[0] === 'diff' && args[3] === 'main...HEAD' ? 'a.ts\n' : null);
    expect(changedFiles('main', git)).toEqual(['a.ts']);
  });
});

describe('runChecks', () => {
  it('runs every check in order when all pass, and times them', () => {
    const ran: string[] = [];
    let clock = 0;
    const results = runChecks(
      ['typecheck', 'test'],
      (command: string[]) => {
        ran.push(command.join(' '));
        clock += 1500;
        return 0;
      },
      () => clock,
    ) as Result[];
    expect(ran).toEqual(['pnpm typecheck', 'pnpm test']);
    expect(results.map((r) => [r.key, r.ok, r.seconds])).toEqual([
      ['typecheck', true, 1.5],
      ['test', true, 1.5],
    ]);
  });

  it('stops at the first failure', () => {
    const ran: string[] = [];
    const results = runChecks(['lintDesign', 'typecheck', 'test'], (command: string[]) => {
      ran.push(command[1]);
      return command[1] === 'typecheck' ? 2 : 0;
    }) as Result[];
    expect(ran).toEqual(['lint:design', 'typecheck']);
    expect(results.at(-1)).toMatchObject({ key: 'typecheck', ok: false });
  });
});

describe('formatSummary and exitCode', () => {
  const passed = [{ key: 'test', label: 'Unit tests', ok: true, seconds: 3 }];

  it('says when no check is needed', () => {
    expect(formatSummary({ files: ['docs/a.md'], keys: [], untested: [], strictTests: false })).toContain('none needed');
  });

  it('shows planned, passed, failed and skipped checks', () => {
    expect(formatSummary({ files: [], keys: ['test'], untested: [], strictTests: false })).toMatch(/Unit tests\s+planned/);
    const text = formatSummary({
      files: ['src/a.ts'],
      keys: ['typecheck', 'test'],
      results: [{ key: 'typecheck', label: 'Typecheck', ok: false, seconds: 4 }],
      untested: [],
      strictTests: false,
    });
    expect(text).toMatch(/Typecheck\s+FAILED after 4s/);
    expect(text).toMatch(/Unit tests\s+skipped/);
  });

  it('lists untested files as a warning, or an error under --strict-tests', () => {
    expect(formatSummary({ files: ['src/a.ts'], keys: [], untested: ['src/a.ts'], strictTests: false })).toContain('Warning: changed source files');
    expect(formatSummary({ files: ['src/a.ts'], keys: [], untested: ['src/a.ts'], strictTests: true })).toContain('Error: changed source files');
  });

  it('fails on a failed check, and on untested files only when strict', () => {
    expect(exitCode({ results: passed, untested: [], strictTests: false })).toBe(0);
    expect(exitCode({ results: [{ ...passed[0], ok: false }], untested: [], strictTests: false })).toBe(1);
    expect(exitCode({ results: passed, untested: ['src/a.ts'], strictTests: false })).toBe(0);
    expect(exitCode({ results: passed, untested: ['src/a.ts'], strictTests: true })).toBe(1);
  });
});
