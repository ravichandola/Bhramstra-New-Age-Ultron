export type Command =
  | { cmd: 'help' }
  | { cmd: 'version' }
  | { cmd: 'usage_error'; message: string }
  | { cmd: 'pack_check'; dir: string }
  | {
    cmd: 'run';
    target: string;
    suite?: string;
    env?: string;
    junit?: string;
    json?: string;
    publish: boolean;
    allowUnapproved: boolean;
  };

export const HELP = `bhramastra-api: run an approved API suite from a pack in CI.

Usage:
  bhramastra-api run <pack folder | suite file> [options]
  bhramastra-api pack check <pack folder>
  bhramastra-api --help | --version

Options for run:
  --suite <id|name>      Which suite of the pack to run (needed when the pack has more than one)
  --env <id|name>        Which environment to use (needed when the pack has more than one)
  --junit <file>         Write a JUnit XML report
  --json <file>          Write the JSON report
  --publish              Post a redacted summary to the workspace (token in BHRAMASTRA_CI_TOKEN)
  --allow-unapproved     Run a suite that is not approved at its pinned revision (prints a warning)

Secrets come only from environment variables named BHRAMASTRA_SECRET_<NAME>, where <NAME> is the
secret name in upper case. A missing secret stops the run before any request is sent.

Exit codes:
  0  every step and check passed
  1  one or more tests failed
  2  configuration problem (arguments, pack, missing secret, unapproved suite)
  3  tool error
`;

const valueOptions = new Set(['--suite', '--env', '--junit', '--json']);

/** Reads the command line (without node and the script). Never throws: a mistake becomes a `usage_error`. */
export function parseArgs(argv: readonly string[]): Command {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) return { cmd: 'help' };
  if (argv.includes('--version')) return { cmd: 'version' };
  const [first, ...rest] = argv;

  if (first === 'pack') {
    if (rest[0] !== 'check') return { cmd: 'usage_error', message: 'Unknown pack command. Use: pack check <pack folder>.' };
    const dir = rest[1];
    if (!dir || dir.startsWith('-') || rest.length > 2) return { cmd: 'usage_error', message: 'Use: pack check <pack folder>.' };
    return { cmd: 'pack_check', dir };
  }
  if (first !== 'run') return { cmd: 'usage_error', message: `Unknown command "${first}". Run with --help to see the commands.` };

  const positional: string[] = [];
  const options: Record<string, string> = {};
  let publish = false;
  let allowUnapproved = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === '--publish') publish = true;
    else if (arg === '--allow-unapproved') allowUnapproved = true;
    else if (arg.startsWith('--token') || arg.startsWith('--ci-token')) {
      return { cmd: 'usage_error', message: 'A CI token is never an argument (it ends up in shell history). Set BHRAMASTRA_CI_TOKEN.' };
    } else if (valueOptions.has(arg)) {
      const value = rest[++i];
      if (value === undefined || value.startsWith('--')) return { cmd: 'usage_error', message: `${arg} needs a value.` };
      options[arg] = value;
    } else if (arg.startsWith('-')) return { cmd: 'usage_error', message: `Unknown option ${arg}.` };
    else positional.push(arg);
  }
  if (positional.length !== 1) return { cmd: 'usage_error', message: 'Use: run <pack folder | suite file>.' };
  return {
    cmd: 'run',
    target: positional[0]!,
    publish,
    allowUnapproved,
    ...(options['--suite'] ? { suite: options['--suite'] } : {}),
    ...(options['--env'] ? { env: options['--env'] } : {}),
    ...(options['--junit'] ? { junit: options['--junit'] } : {}),
    ...(options['--json'] ? { json: options['--json'] } : {}),
  };
}
