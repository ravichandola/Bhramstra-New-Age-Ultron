import {
  REPORT_VERSION,
  isUrlAllowedByHosts,
  runReportSchema,
  type PackEnvironmentFile,
  type PackRequestFile,
  type ReportStep,
  type RunReport,
} from '@bhramastra/api-contracts';
import {
  checkResponse,
  createRunner,
  expandDataRows,
  type ExecuteOverrides,
  type LoadedPack,
  type Transport,
} from '@bhramastra/api-core';

/**
 * A small sequential loop for the CLI: one data row after another, one step after another, no retries.
 *
 * Plan 12's suite runner replaces this file's body behind the same signature (`RunSuiteLocal`). Until then this is the
 * only runner in the CLI. A request is sent once: when a non-idempotent send is lost after it may have left, the step
 * is `unknown` (see `classifySendFailure`) and is never sent again.
 */
export interface RunSuiteInput {
  pack: LoadedPack;
  suiteId: string;
  environment: PackEnvironmentFile | null;
  /** The value of a secret name, from the CI job's environment. */
  secret: (name: string) => string | undefined;
  transport: Transport;
  toolVersion: string;
  allowUnapproved: boolean;
  now?: () => Date;
}
export type RunSuiteLocal = (input: RunSuiteInput) => Promise<RunReport>;

/** Names of every secret a suite needs: auth on its requests, and secret values of the environments it can use. */
export function requiredSecretNames(pack: LoadedPack, suiteId: string, environments: readonly PackEnvironmentFile[]): string[] {
  const names = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === 'object') {
      const keys = Object.keys(node);
      const secret = (node as { secret?: unknown }).secret;
      if (keys.length === 1 && keys[0] === 'secret' && typeof secret === 'string') names.add(secret);
      else Object.values(node).forEach(visit);
    }
  };
  const suite = pack.suites.get(suiteId);
  for (const step of suite?.steps ?? []) visit(pack.requests.get(step.requestId)?.content);
  for (const environment of environments) {
    visit(environment.values);
    visit(environment.authProfiles);
  }
  return [...names].sort();
}

/** The environment variable that holds a secret. */
export const secretEnvVar = (name: string): string => `BHRAMASTRA_SECRET_${name.toUpperCase()}`;

function checkLabel(spec: unknown): string {
  const s = (spec ?? {}) as Record<string, unknown>;
  const detail = typeof s.path === 'string' ? s.path : typeof s.name === 'string' ? s.name : '';
  return [s.type, detail, s.op].filter((p) => typeof p === 'string' && p !== '').join(' ') || 'check';
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function describeFailure(result: { outcome: string; code?: string; name?: string; phase?: string; deadline?: string }): string {
  switch (result.outcome) {
    case 'config_error': return `configuration: ${result.code}${result.name ? ` (${result.name})` : ''}`;
    case 'timeout': return `timed out (${result.deadline})`;
    case 'transport_error': return `the request failed (${result.phase})`;
    case 'outcome_unknown': return 'the connection dropped after the request was sent; the result is unknown and it was not sent again';
    case 'response_unavailable': return 'the response could not be read';
    case 'cancelled': return 'cancelled';
    default: return 'tool error';
  }
}

/** Runs one suite. Resolves with a validated report; never throws for a failing API. */
export const runSuiteLocal: RunSuiteLocal = async (input) => {
  const { pack, environment, transport } = input;
  const suite = pack.suites.get(input.suiteId);
  if (!suite) throw new Error('The suite is not in the pack.');
  const now = input.now ?? (() => new Date());
  const startedAt = now();
  const t0 = performance.now();

  const secretValues = new Set<string>();
  const secrets = {
    async resolve(ref: { secret: string }) {
      const value = input.secret(ref.secret);
      if (value) secretValues.add(value);
      return value;
    },
  };
  const environmentScope: Record<string, string> = {};
  for (const row of environment?.values ?? []) {
    if (!row.enabled) continue;
    if (typeof row.value === 'string') environmentScope[row.key] = row.value;
    else {
      const value = input.secret(row.value.secret);
      if (value !== undefined) { environmentScope[row.key] = value; secretValues.add(value); }
    }
  }
  const authProfiles = environment?.authProfiles ?? {};
  const runner = createRunner({
    transport,
    secrets,
    authProfiles,
    checkDestination: async (url) => isUrlAllowedByHosts(url, environment?.allowedHosts ?? []),
  });

  const rows: RunReport['rows'] = [];
  let toolError = false;
  let configError = false;

  for (const dataRun of expandDataRows(suite)) {
    const local: Record<string, string> = {};
    const steps: ReportStep[] = [];
    let stopped = false;
    for (const step of suite.steps) {
      const request: PackRequestFile | undefined = pack.requests.get(step.requestId);
      const name = request?.name ?? step.id;
      if (!request) throw new Error('A step has no request.');
      if (stopped) {
        steps.push({ stepId: step.id, requestId: request.id, name, status: 'skipped', durationMs: 0, message: 'Not run: an earlier step failed.', checks: [] });
        continue;
      }
      const stepStart = performance.now();
      const scopes = {
        local, data: dataRun.variables, environment: environmentScope,
        collection: Object.fromEntries(request.content.variables.map((v) => [v.key, v.value])),
      };
      const events: { status?: number; headers: [string, string][]; preview: string } = { headers: [], preview: '' };
      const overrides: ExecuteOverrides = {};
      const profile = step.authProfile ? authProfiles[step.authProfile] : undefined;
      if (profile) overrides.authOverride = profile;
      const result = await runner.execute(
        {
          executionId: `${suite.id}:${dataRun.index}:${step.id}`,
          definition: { id: request.id, revision: request.revision, ...request.content.definition },
          compileOptions: { scopes },
          overrides,
        },
        {
          emit(event) {
            if (event.type === 'headers') { events.status = event.data.status; events.headers = event.data.headers; }
            if (event.type === 'preview_chunk') events.preview += event.data.text;
          },
        },
        new AbortController().signal,
      );
      const durationMs = performance.now() - stepStart;
      const base = { stepId: step.id, requestId: request.id, name, durationMs };

      let entry: ReportStep;
      if (result.outcome === 'response') {
        const assertions = request.content.assertions ?? [];
        const report = checkResponse({
          assertions,
          extractions: step.extractOverrides ?? request.content.extractions ?? [],
          response: { status: result.status, headers: events.headers, body: events.preview, truncated: result.truncated, elapsedMs: durationMs },
          resolve: (variable) => local[variable] ?? dataRun.variables[variable] ?? environmentScope[variable],
        });
        Object.assign(local, report.variables);
        for (const value of report.secretValues) secretValues.add(value);
        const checks = report.results.map((r) => ({
          label: clip(checkLabel(r.spec), 200),
          verdict: r.verdict,
          ...(r.reason || r.actual ? { message: clip(r.reason ?? `saw ${r.actual}`, 500) } : {}),
        }));
        let status: ReportStep['status'];
        let message: string | undefined;
        if (report.summary.failed > 0) status = 'failed';
        else if (assertions.length === 0 && result.status >= 400) { status = 'failed'; message = `No checks are saved and the status was ${result.status}.`; }
        else if (report.summary.notChecked > 0) { status = 'skipped'; message = 'Some checks could not run.'; }
        else status = 'passed';
        entry = { ...base, status, httpStatus: result.status, ...(message ? { message } : {}), checks };
      } else {
        const outcomeUnknown = result.outcome === 'outcome_unknown';
        if (result.outcome === 'tool_error') toolError = true;
        if (result.outcome === 'config_error') configError = true;
        entry = { ...base, status: outcomeUnknown ? 'unknown' : 'error', message: clip(describeFailure(result), 500), checks: [] };
      }
      steps.push(entry);
      if (step.onFail === 'stop' && (entry.status === 'failed' || entry.status === 'error' || entry.status === 'unknown')) stopped = true;
    }
    rows.push({ index: dataRun.index, steps });
  }

  const all = rows.flatMap((r) => r.steps);
  const count = (status: ReportStep['status']) => all.filter((s) => s.status === status).length;
  const totals = {
    rows: rows.length, steps: all.length, passed: count('passed'), failed: count('failed'),
    errors: count('error'), unknown: count('unknown'), skipped: count('skipped'),
  };
  const outcome = toolError ? 'tool_error' : configError ? 'configuration'
    : totals.failed + totals.errors + totals.unknown > 0 ? 'failed' : 'passed';
  const report: RunReport = {
    reportVersion: REPORT_VERSION,
    tool: { name: 'bhramastra-api', version: input.toolVersion },
    pack: { name: pack.manifest.name },
    suite: { id: suite.id, name: suite.name, revision: suite.revision, approved: suite.approvedRevision === suite.revision },
    allowUnapproved: input.allowUnapproved,
    startedAt: startedAt.toISOString(),
    durationMs: performance.now() - t0,
    outcome,
    totals,
    rows,
  };
  return runReportSchema.parse(scrub(report, secretValues));
};

/** Replaces every known secret value anywhere in a report: a last guard after each output is already redacted. */
export function scrub<T>(value: T, secrets: Iterable<string>): T {
  let text = JSON.stringify(value);
  for (const secret of secrets) {
    if (secret.length < 4) continue;
    text = text.split(JSON.stringify(secret).slice(1, -1)).join('[redacted]');
  }
  return JSON.parse(text) as T;
}
