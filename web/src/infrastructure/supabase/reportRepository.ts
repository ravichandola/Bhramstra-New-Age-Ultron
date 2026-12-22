import type { ReportRepository } from '../../application/ports';
import type { RegressionResult, RegressionRun, TeamMetric, TeamRun, TeamScan } from '../../domain/reports';
import { check, type ClientProvider } from './client';

/** Managed evidence lives at `<workspace>/evidence/<id>` and is only released by the security-download gateway. */
const EVIDENCE_PATH = /^[a-f0-9-]{36}\/evidence\/[a-f0-9-]{36}$/;

/** The remembered answer for `key`, or a new request. A failed request is forgotten, so it can be tried again. */
function once<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let found = cache.get(key);
  if (!found) {
    found = load();
    cache.set(key, found);
    found.catch(() => cache.delete(key));
  }
  return found;
}

export function supabaseReportRepository(db: ClientProvider): ReportRepository {
  // Shared scan reports never change, so they are downloaded once per visit. Evidence is never cached: each read is re-authorized.
  const files = new Map<string, Promise<string>>();
  async function download(path: string): Promise<Blob> {
    const { data, error, response } = await db().functions.invoke('security-download', { body: { path }, timeout: 15_000 });
    const media = response?.headers.get('x-evidence-content-type');
    if (error || !(data instanceof Blob) || !media || !['application/json','text/plain','image/png','image/jpeg'].includes(media)) throw new Error('Evidence is unavailable, expired or requires a sanitized review.');
    return new Blob([data], { type: media });
  }
  return {
    async runs(workspaceId, limit = 50) {
      const [runs, suites] = await Promise.all([
        db().from('regression_runs').select('id, suite_id, started_at, duration_ms, outcome, summary, results, created_by')
          .eq('workspace_id', workspaceId).is('deleted_at', null).order('started_at', { ascending: false }).limit(limit),
        db().from('suites').select('id, name').eq('workspace_id', workspaceId),
      ]);
      const rows = check(runs) as Array<{
        id: string; suite_id: string; started_at: string; duration_ms: number | null; outcome: TeamRun['outcome']; created_by: string | null;
        summary: { total?: number; passed?: number; failed?: number; flaky?: number } | null;
        results: Array<{ testCaseId: string; title: string; status: string; failedStep?: string; error?: string; steps?: Array<{ title: string }>; artifacts?: Array<{ kind: string; remotePath?: string }> }> | null;
      }>;
      const names = new Map(((check(suites) ?? []) as Array<{ id: string; name: string }>).map((x) => [x.id, x.name]));
      return (rows ?? []).map((r) => ({
        id: r.id,
        suite: names.get(r.suite_id) ?? 'Suite not shared',
        startedAt: r.started_at,
        durationMs: r.duration_ms ?? 0,
        outcome: r.outcome,
        passed: r.summary?.passed ?? 0,
        failed: r.summary?.failed ?? 0,
        flaky: r.summary?.flaky ?? 0,
        total: r.summary?.total ?? 0,
        ranBy: r.created_by,
        failures: (r.results ?? []).filter((x) => x.status === 'failed').map((x) => ({
          testCaseId: x.testCaseId,
          failedStep: x.failedStep ?? null,
          steps: x.steps ?? [],
          title: x.title,
          error: x.error ?? null,
          screenshots: (x.artifacts ?? []).filter((a) => a.kind === 'screenshot' && a.remotePath).map((a) => a.remotePath!),
        })),
      }));
    },

    async runReport(workspaceId, runId) {
      const row = check(
        await db().from('regression_runs').select('id, suite_id, started_at, duration_ms, base_url, outcome, summary, results, error_message, created_by')
          .eq('workspace_id', workspaceId).eq('id', runId).is('deleted_at', null).maybeSingle(),
      ) as null | {
        id: string; suite_id: string; started_at: string; duration_ms: number | null; base_url: string | null; outcome: TeamRun['outcome'];
        summary: Partial<RegressionRun['summary']> | null; results: RegressionResult[] | null; error_message: string | null; created_by: string | null;
      };
      if (!row) return null;
      const suite = check(await db().from('suites').select('name').eq('workspace_id', workspaceId).eq('id', row.suite_id).maybeSingle()) as { name: string } | null;
      return {
        suiteName: suite?.name ?? 'Suite not shared',
        ranBy: row.created_by,
        run: {
          id: row.id,
          suiteId: row.suite_id,
          startedAt: Date.parse(row.started_at),
          durationMs: row.duration_ms ?? 0,
          baseUrl: row.base_url ?? '',
          outcome: row.outcome,
          summary: { total: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, ...row.summary },
          results: (row.results ?? []).map((r) => ({ ...r, artifacts: r.artifacts ?? [], attempts: r.attempts ?? 1, durationMs: r.durationMs ?? 0 })),
          ...(row.error_message ? { errorMessage: row.error_message } : {}),
        },
      };
    },

    async scans(workspaceId, limit = 50) {
      const rows = check(
        await db().from('scan_reports').select('id, origin, target, mode, status, finished_at, started_at, issue_count, summary, report_html_path, created_by')
          .eq('workspace_id', workspaceId).is('deleted_at', null).order('started_at', { ascending: false }).limit(limit),
      ) as Array<{
        id: string; origin: string; target: string; mode: TeamScan['mode']; status: string; finished_at: string | null; started_at: string;
        issue_count: number | null; summary: { failedChecks?: number; passedChecks?: number } | null; report_html_path: string | null; created_by: string | null;
      }>;
      return (rows ?? []).map((r) => ({
        id: r.id,
        origin: r.origin,
        target: r.target,
        mode: r.mode,
        status: r.status,
        finishedAt: r.finished_at ?? r.started_at,
        issues: r.issue_count ?? 0,
        failedChecks: r.summary?.failedChecks ?? 0,
        passedChecks: r.summary?.passedChecks ?? 0,
        htmlPath: r.report_html_path,
        sharedBy: r.created_by,
      }));
    },

    async teamMetrics(workspaceId, days = 30) {
      const rows = check(await db().rpc('team_metrics', { p_workspace: workspaceId, p_days: days })) as Array<{
        page: string; metric: TeamMetric['metric']; samples: number; p75: number; good_share: number; test_cases: number;
      }> | null;
      return (rows ?? []).map((r) => ({ page: r.page, metric: r.metric, samples: r.samples, p75: r.p75, goodShare: r.good_share, testCases: r.test_cases }));
    },

    async fileLink(path) {
      if (!EVIDENCE_PATH.test(path)) {
        const { data, error } = await db().storage.from('workspace').createSignedUrl(path, 300);
        if (error || !data) throw new Error('Could not open the file. It may have been removed by the retention rules.');
        return data.signedUrl;
      }
      const blob = await download(path);
      const link=URL.createObjectURL(blob);
      // A browser-local downloaded copy cannot be remotely recalled; bound this object's lifetime.
      setTimeout(()=>URL.revokeObjectURL(link),60_000);
      return link;
    },

    fileText: (path) => {
      if (EVIDENCE_PATH.test(path)) return download(path).then((blob) => blob.text());
      return once(files, path, async () => {
        const { data, error } = await db().storage.from('workspace').download(path);
        if (error || !data) throw new Error('Could not open the report. It may have been removed by the retention rules.');
        return data.text();
      });
    },
  };
}
