import { REPORT_VERSION, publishSummarySchema, type PublishSummary, type RunReport } from '@bhramastra/api-contracts';

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** What `--publish` sends: totals and failing steps with short messages. No request, response, header or data row. */
export function buildPublishSummary(report: RunReport): PublishSummary {
  const failures = report.rows.flatMap((row) => row.steps)
    .filter((s) => s.status === 'failed' || s.status === 'error' || s.status === 'unknown')
    .slice(0, 50)
    .map((s) => ({
      stepId: s.stepId, name: clip(s.name, 200), status: s.status,
      ...(s.message ?? s.checks.find((c) => c.verdict === 'failed')?.message
        ? { message: clip((s.message ?? s.checks.find((c) => c.verdict === 'failed')?.message) as string, 200) }
        : {}),
    }));
  return publishSummarySchema.parse({
    reportVersion: REPORT_VERSION,
    tool: report.tool,
    suite: { id: report.suite.id, name: report.suite.name, revision: report.suite.revision },
    outcome: report.outcome,
    startedAt: report.startedAt,
    durationMs: report.durationMs,
    totals: report.totals,
    failures,
  });
}

export type PublishResult = { ok: true } | { ok: false; message: string };

/**
 * Posts the summary to the workspace. The token is read by the caller from BHRAMASTRA_CI_TOKEN and used only as the
 * Authorization header; it is never logged and never part of an error message.
 */
export async function publishSummary(
  baseUrl: string,
  token: string,
  summary: PublishSummary,
  fetchImpl: typeof fetch = fetch,
): Promise<PublishResult> {
  let url: string;
  try {
    const base = new URL(baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') {
      return { ok: false, message: 'Publishing requires an HTTPS workspace origin without credentials, a path or query.' };
    }
    url = `${base.origin}/functions/v1/ci-api-publish`;
  } catch {
    return { ok: false, message: 'Publishing requires a valid HTTPS workspace origin.' };
  }
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(summary),
    });
    if (response.ok) return { ok: true };
    if (response.status === 401) return { ok: false, message: 'The workspace did not accept the CI token. Ask an owner or admin for a new one.' };
    return { ok: false, message: `The workspace answered ${response.status} when publishing.` };
  } catch {
    return { ok: false, message: 'Could not reach the workspace to publish the result.' };
  }
}
