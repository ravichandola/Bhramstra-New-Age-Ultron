import {
  SCAN_SCHEMA_VERSION,
  type CheckOutcome,
  type IssueSeverity,
  type ScanCompleteness,
  type ScanReport,
  type ScanRun,
} from './contracts';
import { aggregatePageCoverage } from './checks/evaluators';
import { sanitizeScanRun } from './redact';

const SEVERITY_RANK: Record<IssueSeverity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function computeCompleteness(run: ScanRun): ScanCompleteness {
  if (run.status === 'failed') return 'failed';
  if (
    run.status === 'partial' ||
    run.status === 'cancelled' ||
    run.status === 'interrupted'
  ) {
    return 'partial';
  }
  if (run.status === 'completed') return 'complete';
  return 'partial';
}

export function buildScanReport(rawRun: ScanRun): ScanReport {
  const run = sanitizeScanRun(rawRun);

  let inspectedPages = 0;
  let probedLinks = 0;
  let reachableLinks = 0;
  let passedChecks = 0;
  let failedChecks = 0;
  let skippedChecks = 0;
  let restrictedChecks = 0;
  const issues: CheckOutcome[] = [];

  for (const page of run.pages) {
    if (
      page.inspectionScope === 'dom_snapshot' ||
      page.inspectionScope === 'rendered_page'
    ) {
      inspectedPages += 1;
      if (
        page.depth > 0 &&
        (page.responseStatus === undefined ||
          page.responseStatus === null ||
          (page.responseStatus >= 200 && page.responseStatus < 400))
      ) {
        reachableLinks += 1;
      }
    } else if (
      page.inspectionScope === 'head_probe' ||
      page.inspectionScope === 'get_probe'
    ) {
      probedLinks += 1;
      if (page.outcomes.some((o) => o.checkType === 'LinkProbe' && o.status === 'PASS')) {
        reachableLinks += 1;
      }
    }

    for (const outcome of page.outcomes) {
      if (outcome.status === 'PASS') passedChecks += 1;
      else if (outcome.status === 'FAIL') {
        failedChecks += 1;
        issues.push(outcome);
      } else if (outcome.status === 'SKIPPED') skippedChecks += 1;
      else if (outcome.status === 'RESTRICTED') restrictedChecks += 1;
    }
  }

  issues.sort((a, b) => {
    const rankA = SEVERITY_RANK[a.severity ?? 'low'];
    const rankB = SEVERITY_RANK[b.severity ?? 'low'];
    if (rankA !== rankB) return rankA - rankB;
    const urlCmp = a.pageUrl.localeCompare(b.pageUrl);
    if (urlCmp !== 0) return urlCmp;
    return a.ruleId.localeCompare(b.ruleId);
  });

  const evaluatedCount = passedChecks + failedChecks;
  const passRatePct =
    evaluatedCount > 0 ? Math.round((passedChecks / evaluatedCount) * 100) : null;

  const endTs = run.finishedAt ?? run.updatedAt ?? run.startedAt;
  const durationMs = Math.max(0, endTs - run.startedAt);
  const coverageReasons = aggregatePageCoverage(run.pages, run.coverageEvents);

  return {
    schemaVersion: SCAN_SCHEMA_VERSION,
    generatedAt: endTs,
    run: {
      runId: run.runId,
      mode: run.mode,
      quickPreset: run.quickPreset,
      sanitizedTarget: run.sanitizedTarget,
      origin: run.origin,
      domainProfileId: run.domainProfileId,
      domainProfileVersion: run.domainProfileVersion,
      targetProfileId: run.targetProfileId,
      targetProfileVersion: run.targetProfileVersion,
      status: run.status,
      completeness: computeCompleteness(run),
      terminalReason: run.terminalReason,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      durationMs,
    },
    summary: {
      attemptedPages: run.progress.attemptedPages,
      inspectedPages,
      probedLinks: Math.max(probedLinks, run.progress.probedLinks),
      reachableLinks,
      passedChecks,
      failedChecks,
      skippedChecks,
      restrictedChecks,
      passRatePct,
      completeness: computeCompleteness(run),
    },
    pages: run.pages,
    issues,
    coverageReasons,
  };
}

export function buildScanReportJson(report: ScanReport): string {
  return JSON.stringify(report, null, 2);
}

function escapeMarkdownText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/([`*_[\]()#+\-!|<>])/g, '\\$1')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function buildScanReportMarkdown(report: ScanReport): string {
  const passRateLabel =
    report.summary.passRatePct === null ? 'Unavailable' : `${report.summary.passRatePct}%`;
  const lines: string[] = [
    `# Bhramastra Exploratory Scan Report`,
    '',
    `- **Run ID:** \`${escapeMarkdownText(report.run.runId)}\``,
    `- **Mode:** ${report.run.mode}`,
    `- **Target:** \`${escapeMarkdownText(report.run.sanitizedTarget)}\``,
    `- **Domain Profile:** ${report.run.domainProfileId} (v${escapeMarkdownText(report.run.domainProfileVersion)})`,
    ...(report.run.targetProfileId
      ? [`- **Target Profile:** ${escapeMarkdownText(report.run.targetProfileId)}`]
      : []),
    `- **Status:** ${report.run.status} (${report.run.completeness})`,
    ...(report.run.terminalReason
      ? [`- **Terminal Reason:** ${escapeMarkdownText(report.run.terminalReason)}`]
      : []),
    '',
    '## Working Summary',
    `| Metric | Value |`,
    `| --- | --- |`,
    `| Attempted pages | ${report.summary.attemptedPages} |`,
    `| Inspected pages | ${report.summary.inspectedPages} |`,
    `| Probed links | ${report.summary.probedLinks} |`,
    `| Reachable links | ${report.summary.reachableLinks} |`,
    `| Passed checks | ${report.summary.passedChecks} |`,
    `| Failed checks | ${report.summary.failedChecks} |`,
    `| Skipped checks | ${report.summary.skippedChecks} |`,
    `| Restricted checks | ${report.summary.restrictedChecks} |`,
    `| Pass rate | ${passRateLabel} |`,
    '',
    '## Issues Detected',
  ];

  if (report.issues.length === 0) {
    lines.push('No issues detected.');
  } else {
    lines.push('| Severity | Category | Page | Target | Expected vs Observed | Count |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const issue of report.issues) {
      const sev = (issue.severity ?? 'low').toUpperCase();
      const cat = issue.category ?? 'DOMAIN_RULE_VIOLATION';
      const expected = issue.evidence.expected
        ? `Expected: ${escapeMarkdownText(issue.evidence.expected)}`
        : '';
      const observed = issue.evidence.observed
        ? `Observed: ${escapeMarkdownText(issue.evidence.observed)}`
        : '';
      const details = [expected, observed].filter(Boolean).join('; ') || '—';
      lines.push(
        `| ${sev} | ${cat} | ${escapeMarkdownText(issue.pageUrl)} | ${escapeMarkdownText(issue.target)} | ${details} | ${issue.occurrenceCount} |`
      );
    }
  }

  lines.push('');
  lines.push('## Coverage & Restrictions');
  if (report.coverageReasons.length === 0) {
    lines.push('No skipped or restricted coverage limits recorded.');
  } else {
    lines.push('| Reason | Count | Details |');
    lines.push('| --- | --- | --- |');
    for (const ev of report.coverageReasons) {
      lines.push(
        `| ${escapeMarkdownText(ev.code)} | ${ev.count} | ${escapeMarkdownText(ev.message)} |`
      );
    }
  }

  return lines.join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildScanReportHtml(report: ScanReport): string {
  const passRateLabel =
    report.summary.passRatePct === null ? 'Unavailable' : `${report.summary.passRatePct}%`;
  const issuesRows =
    report.issues.length === 0
      ? '<p>No issues detected.</p>'
      : `<table><thead><tr><th>Severity</th><th>Category</th><th>Page</th><th>Target</th><th>Details</th><th>Count</th></tr></thead><tbody>${report.issues
          .map((issue) => {
            const detail = [issue.evidence.expected, issue.evidence.observed]
              .filter(Boolean)
              .join(' — ');
            return `<tr><td>${escapeHtml((issue.severity ?? 'low').toUpperCase())}</td><td>${escapeHtml(issue.category ?? '')}</td><td>${escapeHtml(issue.pageUrl)}</td><td><code>${escapeHtml(issue.target)}</code></td><td>${escapeHtml(detail)}</td><td>${issue.occurrenceCount}</td></tr>`;
          })
          .join('')}</tbody></table>`;

  const coverageRows =
    report.coverageReasons.length === 0
      ? '<p>No skipped or restricted coverage limits recorded.</p>'
      : `<ul>${report.coverageReasons
          .map(
            (ev) =>
              `<li><strong>${escapeHtml(ev.code)}</strong> (${ev.count}): ${escapeHtml(ev.message)}</li>`
          )
          .join('')}</ul>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Bhramastra Scan Report</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; line-height: 1.5; color: #151823; }
  table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
  th, td { border: 1px solid #d4d8e2; padding: 0.5rem; text-align: left; }
  code { font-family: monospace; }
</style>
</head>
<body>
  <h1>Bhramastra Exploratory Scan Report</h1>
  <p><strong>Target:</strong> <code>${escapeHtml(report.run.sanitizedTarget)}</code> · <strong>Mode:</strong> ${escapeHtml(report.run.mode)} · <strong>Domain:</strong> ${escapeHtml(report.run.domainProfileId)} · <strong>Status:</strong> ${escapeHtml(report.run.status)} (${escapeHtml(report.run.completeness)})</p>
  <h2>Working Summary</h2>
  <p>Inspected pages: ${report.summary.inspectedPages} (Attempted: ${report.summary.attemptedPages}) · Probed links: ${report.summary.probedLinks} (Reachable: ${report.summary.reachableLinks}) · Passed: ${report.summary.passedChecks} · Failed: ${report.summary.failedChecks} · Pass rate: ${escapeHtml(passRateLabel)}</p>
  <h2>Issues Detected</h2>
  ${issuesRows}
  <h2>Coverage &amp; Restrictions</h2>
  ${coverageRows}
</body>
</html>`;
}
