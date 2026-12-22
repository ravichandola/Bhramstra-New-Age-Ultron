import type { ReportStep, RunReport } from '@bhramastra/api-contracts';

const escape = (text: string) =>
  // XML 1.0 forbids most control characters; drop them, escape the five specials.
  text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd]/g, '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

const seconds = (ms: number) => (ms / 1000).toFixed(3);

interface Case { name: string; time: number; kind: 'pass' | 'failure' | 'error' | 'skipped'; message?: string }

/** Step-level problem (no response, unknown outcome, a bad status with no checks), apart from failed checks. */
function stepCase(step: ReportStep): Case {
  const base = { name: step.name, time: step.durationMs };
  if (step.status === 'error') return { ...base, kind: 'error', message: step.message ?? 'The request failed.' };
  if (step.status === 'unknown') return { ...base, kind: 'error', message: step.message ?? 'The outcome is unknown.' };
  if (step.status === 'skipped' && step.checks.length === 0) return { ...base, kind: 'skipped', message: step.message ?? 'Not run.' };
  if (step.status === 'failed' && !step.checks.some((c) => c.verdict === 'failed')) return { ...base, kind: 'failure', message: step.message ?? 'The step failed.' };
  return { ...base, kind: 'pass' };
}

function caseXml(classname: string, c: Case): string {
  const head = `<testcase classname="${escape(classname)}" name="${escape(c.name)}" time="${seconds(c.time)}"`;
  if (c.kind === 'pass') return `${head}/>`;
  const tag = c.kind === 'skipped' ? 'skipped' : c.kind;
  const attrs = c.kind === 'skipped' ? ` message="${escape(c.message ?? '')}"` : ` message="${escape(c.message ?? '')}" type="${c.kind}"`;
  return `${head}><${tag}${attrs}/></testcase>`;
}

/**
 * JUnit XML (WB-CI-02): one testsuite per data row, one testcase per step and one per check.
 * A check that did not run (`not_checked`) is a skipped testcase with its reason; an unknown outcome is an error.
 */
export function toJUnit(report: RunReport, hostname = 'localhost'): string {
  const suites = report.rows.map((row) => {
    const label = report.rows.length > 1 ? `${report.suite.name} [row ${row.index + 1}]` : report.suite.name;
    const cases: Case[] = [];
    const stepCases: string[] = [];
    for (const step of row.steps) {
      cases.push(stepCase(step));
      stepCases.push(caseXml(label, cases[cases.length - 1]!));
      for (const check of step.checks) {
        const c: Case = {
          name: `${step.name}: ${check.label}`, time: 0,
          kind: check.verdict === 'passed' ? 'pass' : check.verdict === 'failed' ? 'failure' : 'skipped',
          message: check.message ?? (check.verdict === 'not_checked' ? 'This check could not run.' : 'The check failed.'),
        };
        cases.push(c);
        stepCases.push(caseXml(label, c));
      }
    }
    const n = (kind: Case['kind']) => cases.filter((c) => c.kind === kind).length;
    const time = row.steps.reduce((sum, s) => sum + s.durationMs, 0);
    return `  <testsuite id="${row.index}" package="${escape(report.suite.name)}" name="${escape(label)}" hostname="${escape(hostname)}" tests="${cases.length}" failures="${n('failure')}" errors="${n('error')}" skipped="${n('skipped')}" time="${seconds(time)}" timestamp="${report.startedAt.replace(/\.\d+Z$/, '')}">\n    <properties/>\n${stepCases.map((x) => `    ${x}`).join('\n')}\n    <system-out/>\n    <system-err/>\n  </testsuite>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${suites.join('\n')}\n</testsuites>\n`;
}
