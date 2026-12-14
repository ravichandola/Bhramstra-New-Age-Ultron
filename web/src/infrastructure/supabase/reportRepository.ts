import type { ReportRepository } from '../../application/ports';
import type { TeamMetric, TeamRun, TeamScan } from '../../domain/reports';
import { check, type ClientProvider } from './client';

export function supabaseReportRepository(db: ClientProvider): ReportRepository {
  return {
    async runs(workspaceId, limit = 50) {
      const [runs, suites] = await Promise.all([
        db().from('regression_runs').select('id, suite_id, started_at, outcome, summary, results, created_by')
          .eq('workspace_id', workspaceId).is('deleted_at', null).order('started_at', { ascending: false }).limit(limit),
        db().from('suites').select('id, name').eq('workspace_id', workspaceId),
      ]);
      const rows = check(runs) as Array<{
        id: string; suite_id: string; started_at: string; outcome: TeamRun['outcome']; created_by: string | null;
        summary: { total?: number; passed?: number; failed?: number; flaky?: number } | null;
        results: Array<{ testCaseId: string; title: string; status: string; failedStep?: string; error?: string; steps?: Array<{ title: string }>; artifacts?: Array<{ kind: string; remotePath?: string }> }> | null;
      }>;
      const names = new Map(((check(suites) ?? []) as Array<{ id: string; name: string }>).map((x) => [x.id, x.name]));
      return (rows ?? []).map((r) => ({
        id: r.id,
        suite: names.get(r.suite_id) ?? 'Suite not shared',
        startedAt: r.started_at,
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
      const { data, error } = await db().storage.from('workspace').createSignedUrl(path, 300);
      if (error || !data) throw new Error('Could not open the file. It may have been removed by the retention rules.');
      return data.signedUrl;
    },

    async fileText(path) {
      const { data, error } = await db().storage.from('workspace').download(path);
      if (error || !data) throw new Error('Could not open the report. It may have been removed by the retention rules.');
      return data.text();
    },
  };
}
