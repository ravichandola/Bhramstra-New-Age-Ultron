/** A run as a document. Requests and responses in it are already without credentials. */
import type { ApiRun, Verdict } from '../../apiRun/types';

export const VERDICT_LABEL: Record<Verdict, string> = { passed: 'Passed', failed: 'Failed', review: 'Needs review', skipped: 'Skipped' };

export const countVerdicts = (run: Pick<ApiRun, 'results'>): Record<Verdict, number> =>
  run.results.reduce((all, r) => ({ ...all, [r.verdict]: all[r.verdict] + 1 }), { passed: 0, failed: 0, review: 0, skipped: 0 });

export function runMarkdown(name: string, run: ApiRun): string {
  const counts = countVerdicts(run);
  const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  return [
    `# ${name}: API run`,
    '',
    `${new Date(run.startedAt).toISOString()} against ${run.baseUrl}`,
    '',
    (Object.keys(VERDICT_LABEL) as Verdict[]).map((v) => `${VERDICT_LABEL[v]}: ${counts[v]}`).join(' · '),
    '',
    '| Result | Case | Status | Time (ms) | Detail |',
    '|---|---|---|---|---|',
    ...run.results.map((r) => {
      const detail = r.note ?? r.checks.filter((c) => c.verdict !== 'passed').map((c) => `${c.label}${c.detail ? ` (${c.detail})` : ''}`).join('; ');
      return `| ${VERDICT_LABEL[r.verdict]} | ${cell(r.title)} | ${r.status ?? ''} | ${r.ms ?? ''} | ${cell(detail)} |`;
    }),
  ].join('\n');
}
