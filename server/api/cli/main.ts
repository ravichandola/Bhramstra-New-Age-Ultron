import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { CLI_EXIT, type CliExitCode, type PackEnvironmentFile, type RunReport } from '@bhramastra/api-contracts';
import { checkPack, readPack, type LoadedPack, type Transport } from '@bhramastra/api-core';
import { HELP, parseArgs } from './args.ts';
import { toJUnit } from './junit.ts';
import { requiredSecretNames, runSuiteLocal, scrub, secretEnvVar, type RunSuiteLocal } from './localRun.ts';
import { createNodeTransport } from './nodeTransport.ts';
import { readPackDir } from './packDir.ts';
import { buildPublishSummary, publishSummary } from './publish.ts';

export const CLI_VERSION = '0.1.0';

export interface CliDeps {
  env: Record<string, string | undefined>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  transport?: Transport;
  fetch?: typeof fetch;
  runSuite?: RunSuiteLocal;
  version?: string;
}

/** A problem the person can fix (exit 2). */
class ConfigProblem extends Error {}

function resolveTarget(target: string): { root: string; suiteFile?: string } {
  const path = resolve(target);
  const info = statSync(path, { throwIfNoEntry: false });
  if (!info) throw new ConfigProblem(`${target} does not exist.`);
  if (info.isFile()) {
    return { root: dirname(dirname(path)), suiteFile: basename(path) };
  }
  if (statSync(join(path, 'pack.json'), { throwIfNoEntry: false })?.isFile()) return { root: path };
  if (statSync(join(path, 'bhramastra-api', 'pack.json'), { throwIfNoEntry: false })?.isFile()) return { root: join(path, 'bhramastra-api') };
  throw new ConfigProblem(`${target} is not a pack: there is no pack.json (looked in the folder and in bhramastra-api/).`);
}

function loadPack(root: string): LoadedPack {
  let files;
  try {
    files = readPackDir(root);
  } catch (error) {
    throw new ConfigProblem((error as Error).message);
  }
  const findings = checkPack(files);
  if (findings.length > 0) {
    throw new ConfigProblem(`The pack holds credential-like values. ${findings.map((f) => `${f.file}: ${f.key}`).join('; ')}. Run "pack check" for details.`);
  }
  const read = readPack(files);
  if (!read.ok) throw new ConfigProblem(read.errors.join(' '));
  return read.pack;
}

const matches = (query: string, entry: { id: string; name: string }) => entry.id === query || entry.name === query;

function pickSuite(pack: LoadedPack, query: string | undefined, suiteFile: string | undefined): string {
  const suites = [...pack.suites.values()];
  if (suiteFile) {
    const found = suites.find((s) => `${s.id}.json` === suiteFile);
    if (!found) throw new ConfigProblem(`${suiteFile} is not a suite of this pack.`);
    return found.id;
  }
  if (query) {
    const found = suites.filter((s) => matches(query, s));
    if (found.length !== 1) throw new ConfigProblem(`${found.length === 0 ? 'No suite' : 'More than one suite'} matches "${query}".`);
    return found[0]!.id;
  }
  if (suites.length !== 1) throw new ConfigProblem(`The pack has ${suites.length} suites. Choose one with --suite <id|name>.`);
  return suites[0]!.id;
}

function pickEnvironment(pack: LoadedPack, query: string | undefined): PackEnvironmentFile | null {
  const all = [...pack.environments.values()];
  if (query) {
    const found = all.filter((e) => matches(query, e));
    if (found.length !== 1) throw new ConfigProblem(`${found.length === 0 ? 'No environment' : 'More than one environment'} matches "${query}".`);
    return found[0]!;
  }
  if (all.length > 1) throw new ConfigProblem(`The pack has ${all.length} environments. Choose one with --env <id|name>.`);
  return all[0] ?? null;
}

function writeOut(path: string, text: string): void {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

const exitFor = (outcome: RunReport['outcome']): CliExitCode =>
  outcome === 'passed' ? CLI_EXIT.passed : outcome === 'failed' ? CLI_EXIT.testFailures : outcome === 'configuration' ? CLI_EXIT.configuration : CLI_EXIT.toolError;

/** Runs the CLI and returns its exit code. Never throws and never prints a secret value. */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<CliExitCode> {
  const version = deps.version ?? CLI_VERSION;
  const command = parseArgs(argv);
  const secretValues: string[] = [];
  try {
    if (command.cmd === 'help') { deps.stdout(HELP); return CLI_EXIT.passed; }
    if (command.cmd === 'version') { deps.stdout(`${version}\n`); return CLI_EXIT.passed; }
    if (command.cmd === 'usage_error') { deps.stderr(`${command.message}\n`); return CLI_EXIT.configuration; }

    if (command.cmd === 'pack_check') {
      const { root } = resolveTarget(command.dir);
      let files;
      try { files = readPackDir(root); } catch (error) { throw new ConfigProblem((error as Error).message); }
      const findings = checkPack(files);
      if (findings.length === 0) { deps.stdout('The pack holds no credential-like values.\n'); return CLI_EXIT.passed; }
      for (const f of findings) deps.stderr(`${f.file}: ${f.key || '(file)'} at ${f.path || '-'}: ${f.reason}\n`);
      deps.stderr(`${findings.length} credential-like value${findings.length === 1 ? '' : 's'} found. Replace each with a secret reference.\n`);
      return CLI_EXIT.configuration;
    }

    const { root, suiteFile } = resolveTarget(command.target);
    const pack = loadPack(root);
    const suiteId = pickSuite(pack, command.suite, suiteFile);
    const suite = pack.suites.get(suiteId)!;
    const environment = pickEnvironment(pack, command.env);

    if (suite.approvedRevision !== suite.revision) {
      const detail = suite.approvedRevision === null ? 'has no approval' : `is approved at revision ${suite.approvedRevision}, not revision ${suite.revision}`;
      if (!command.allowUnapproved) {
        throw new ConfigProblem(`The suite "${suite.name}" ${detail}. Ask a reviewer to approve it, or pass --allow-unapproved to run it anyway.`);
      }
      deps.stderr(`WARNING: running the suite "${suite.name}" which ${detail}. Nobody reviewed this revision. Do not use --allow-unapproved on a protected branch.\n`);
    }
    for (const step of suite.steps) {
      const request = pack.requests.get(step.requestId);
      if (request && request.revision !== step.requestRevision) {
        throw new ConfigProblem(`Step "${step.id}" pins revision ${step.requestRevision} of "${request.name}" but the pack holds revision ${request.revision}. Pull the pack again.`);
      }
    }

    const usedEnvs = environment ? [environment] : [];
    const needed = requiredSecretNames(pack, suiteId, usedEnvs);
    const missing = needed.filter((name) => !deps.env[secretEnvVar(name)]);
    if (missing.length > 0) {
      deps.stderr(`Missing secret${missing.length === 1 ? '' : 's'}: ${missing.map((n) => `${n} (set ${secretEnvVar(n)})`).join(', ')}. No request was sent.\n`);
      return CLI_EXIT.configuration;
    }
    for (const name of needed) secretValues.push(deps.env[secretEnvVar(name)]!);

    const apiUrl = deps.env.BHRAMASTRA_API_URL;
    const ciToken = deps.env.BHRAMASTRA_CI_TOKEN;
    if (ciToken) secretValues.push(ciToken);
    if (command.publish && (!ciToken || !apiUrl)) {
      deps.stderr('--publish needs BHRAMASTRA_CI_TOKEN and BHRAMASTRA_API_URL in the environment. No request was sent.\n');
      return CLI_EXIT.configuration;
    }

    const run = deps.runSuite ?? runSuiteLocal;
    const raw = await run({
      pack, suiteId, environment,
      secret: (name) => deps.env[secretEnvVar(name)],
      transport: deps.transport ?? createNodeTransport(),
      toolVersion: version,
      allowUnapproved: command.allowUnapproved,
    });
    const report = scrub(raw, secretValues);

    if (command.junit) writeOut(command.junit, toJUnit(report));
    if (command.json) writeOut(command.json, `${JSON.stringify(report, null, 2)}\n`);
    const t = report.totals;
    deps.stdout(`${report.suite.name}: ${t.steps} steps over ${t.rows} row${t.rows === 1 ? '' : 's'}, ${t.passed} passed, ${t.failed} failed, ${t.errors} errors, ${t.unknown} unknown, ${t.skipped} skipped.\n`);

    let code = exitFor(report.outcome);
    if (command.publish && ciToken && apiUrl) {
      const published = await publishSummary(apiUrl, ciToken, buildPublishSummary(report), deps.fetch ?? fetch);
      if (!published.ok) {
        deps.stderr(`${published.message}\n`);
        if (code === CLI_EXIT.passed) code = CLI_EXIT.toolError;
      }
    }
    return code;
  } catch (error) {
    if (error instanceof ConfigProblem) {
      deps.stderr(`${error.message}\n`);
      return CLI_EXIT.configuration;
    }
    // A stack trace or message could carry request data. Say what failed, not why.
    deps.stderr('The tool failed unexpectedly. Run again; if it repeats, report it with the command you ran (no secrets).\n');
    return CLI_EXIT.toolError;
  }
}
