import {
  SCAN_SCHEMA_VERSION,
  isTerminalScanStatus,
  type CheckEvidence,
  type CheckOutcome,
  type IssueSeverity,
  type ScanCompleteness,
  type ScanIssue,
  type ScanReport,
  type ScanRun,
} from './contracts';
import { aggregatePageCoverage } from './checks/evaluators';
import { sanitizeScanRun } from './redact';
import { brandFooter, brandHeader, escapeHtml, htmlDocument } from '../exporters/brandHtml';
import { buildIssuesByCategoryHtml, buildManagementSummaryHtml, formatReportDate } from './reportHtml';
import { REPORT_PAGES_SCRIPT, reportPages } from './reportPages';
import {
  buildCoverageDetails,
  describeScanCoverage,
  INSPECTION_LABELS,
  scanCheckLabel,
  scanCoverageLabel,
  scanPageKind,
  summarizeScanPageAttempts,
} from './reportDetails';

const MAX_LISTED_AFFECTED_PAGES = 20;

/** Merges identical findings that occur on several pages into one issue that lists the pages. */
export function mergeIssuesAcrossPages(outcomes: CheckOutcome[]): ScanIssue[] {
  const groups = new Map<string, { issue: ScanIssue; urls: Set<string> }>();
  for (const outcome of outcomes) {
    const key = [
      outcome.category ?? '',
      outcome.ruleId,
      outcome.severity ?? '',
      outcome.target,
      outcome.evidence.expected ?? '',
      outcome.evidence.observed ?? '',
      outcome.evidence.statusCode ?? '',
      outcome.evidence.errorClass ?? '',
    ].join('|');
    const hit = groups.get(key);
    if (hit) {
      hit.issue.occurrenceCount += outcome.occurrenceCount;
      hit.urls.add(outcome.pageUrl);
    } else {
      groups.set(key, { issue: { ...outcome }, urls: new Set([outcome.pageUrl]) });
    }
  }
  return [...groups.values()].map(({ issue, urls }) => {
    if (urls.size <= 1) return issue;
    return {
      ...issue,
      affectedPageCount: urls.size,
      affectedPages: [...urls].sort().slice(0, MAX_LISTED_AFFECTED_PAGES),
    };
  });
}

/** Short page label for text exports: the first page plus how many others share the issue. */
export function describeIssuePages(issue: ScanIssue): string {
  const more = (issue.affectedPageCount ?? 1) - 1;
  return more > 0 ? `${issue.pageUrl} (+${more} more ${more === 1 ? 'page' : 'pages'})` : issue.pageUrl;
}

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
  let restrictedPages = 0;
  let incompletePages = 0;
  let pendingPages = 0;
  let passedChecks = 0;
  let failedChecks = 0;
  let skippedChecks = 0;
  let restrictedChecks = 0;
  const failedOutcomes: CheckOutcome[] = [];

  const byPageId = new Map(run.pages.map((page) => [page.pageId, page]));
  const pages = run.pages.map((page) => {
    const kind = scanPageKind(page);
    const didNotFinish = isTerminalScanStatus(run.status) && page.inspectionScope === 'pending';
    const inspectionScope = didNotFinish ? 'skipped' : page.inspectionScope;
    const checkCounts = { PASS: 0, FAIL: 0, SKIPPED: 0, RESTRICTED: 0 };
    if (
      inspectionScope === 'dom_snapshot' ||
      inspectionScope === 'rendered_page'
    ) {
      inspectedPages += 1;
      if (
        page.depth > 0 &&
        page.responseStatus != null &&
        page.responseStatus >= 200 && page.responseStatus < 400
      ) {
        reachableLinks += 1;
      }
    } else if (kind === 'link_probe') {
      probedLinks += 1;
      if (page.outcomes.some((o) => o.checkType === 'LinkProbe' && o.status === 'PASS')) {
        reachableLinks += 1;
      }
    } else if (inspectionScope === 'restricted') restrictedPages += 1;
    else if (inspectionScope === 'skipped') incompletePages += 1;
    else if (inspectionScope === 'pending') pendingPages += 1;

    for (const outcome of page.outcomes) {
      checkCounts[outcome.status] += 1;
      if (outcome.status === 'PASS') passedChecks += 1;
      else if (outcome.status === 'FAIL') {
        failedChecks += 1;
        failedOutcomes.push(outcome);
      } else if (outcome.status === 'SKIPPED') skippedChecks += 1;
      else if (outcome.status === 'RESTRICTED') restrictedChecks += 1;
    }
    return {
      ...page,
      kind,
      inspectionScope,
      sourcePageUrl: page.sourcePageId ? byPageId.get(page.sourcePageId)?.displayUrl : undefined,
      checkCounts,
      coverageEvents: didNotFinish ? [
        ...page.coverageEvents,
        {
          code: 'inspection_incomplete' as const,
          message: `The attempt had no completed result when the scan became ${run.status}.`,
          pageId: page.pageId,
          target: page.displayUrl,
          count: 1,
        },
      ] : page.coverageEvents,
    };
  });

  const issues = mergeIssuesAcrossPages(failedOutcomes);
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
  const coverageReasons = aggregatePageCoverage(pages, run.coverageEvents);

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
      maxPages: run.progress.maxPages,
      inspectedPages,
      restrictedPages,
      incompletePages,
      pendingPages,
      unrecordedPages: Math.max(0, run.progress.attemptedPages - inspectedPages -
        restrictedPages - incompletePages - pendingPages),
      probedLinks: Math.max(probedLinks, run.progress.probedLinks),
      reachableLinks,
      passedChecks,
      failedChecks,
      skippedChecks,
      restrictedChecks,
      passRatePct,
      completeness: computeCompleteness(run),
    },
    pages,
    issues,
    coverageReasons,
    coverageDetails: buildCoverageDetails(pages, run.coverageEvents).map((entry) => ({
      ...entry,
      observed: describeScanCoverage(entry),
    })),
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

function formatMarkdownEvidence(evidence: CheckEvidence): string {
  const fields = [
    evidence.expected && `Expected: ${evidence.expected}`,
    evidence.observed && `Observed: ${evidence.observed}`,
    evidence.statusCode !== undefined && `HTTP status: ${evidence.statusCode}`,
    evidence.errorClass && `Error class: ${evidence.errorClass}`,
    evidence.method && `Method: ${evidence.method}`,
    evidence.detail && `Detail: ${evidence.detail}`,
  ];
  return fields.filter((field): field is string => Boolean(field)).map(escapeMarkdownText).join(' · ') || '—';
}

function formatReportTime(timestamp: number | null): string {
  if (timestamp === null) return '—';
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '—' : date.toISOString();
}

function summaryRows(
  report: ScanReport,
  pageSummary: ReturnType<typeof summarizeScanPageAttempts>
): [string, string | number][] {
  const summary = report.summary;
  const { attempts, counts } = pageSummary;
  return [
    ['Attempted pages', attempts.length],
    ['Page limit', summary.maxPages],
    ['Inspected pages', counts.Inspected],
    ['Restricted pages', counts.Restricted],
    ['Redirected pages', counts.Redirected],
    ['Failed pages', counts.Failed],
    ['Incomplete pages', counts.Incomplete],
    ['In-progress pages', counts['In progress']],
    ['Attempts without saved details', summary.unrecordedPages],
    ['Probed links', summary.probedLinks],
    ['Reachable links', summary.reachableLinks],
    ['Passed checks', summary.passedChecks],
    ['Failed checks', summary.failedChecks],
    ['Skipped checks', summary.skippedChecks],
    ['Restricted checks', summary.restrictedChecks],
    ['Pass rate', summary.passRatePct === null ? 'Unavailable' : `${summary.passRatePct}%`],
  ];
}

function pageCheckSummary(page: ScanReport['pages'][number]): string {
  const counts = page.checkCounts;
  return `${counts.PASS} pass · ${counts.FAIL} fail · ${counts.SKIPPED} skipped · ${counts.RESTRICTED} restricted`;
}

function formatPageVitalsMarkdown(page: ScanReport['pages'][number]): string[] {
  const v = page.vitals;
  if (!v) return [];
  const cp = v.clientPerf;
  const rows: [string, string][] = [
    ['Overall rating', v.overallRating ?? 'N/A'],
    ['LCP / FCP / TTFB', `${v.lcp ? `${v.lcp.value} ms` : 'N/A'} / ${v.fcp ? `${v.fcp.value} ms` : 'N/A'} / ${v.ttfb ? `${v.ttfb.value} ms` : 'N/A'}`],
    ['INP / CLS', `${v.inp ? `${v.inp.value} ms` : 'N/A'} / ${v.cls ? `${v.cls.value}` : 'N/A'}`],
  ];
  if (cp?.cpuRendering) {
    rows.push([
      'TBT / FP / Shifts',
      `${cp.cpuRendering.tbtMs} ms / ${cp.cpuRendering.fpMs !== undefined ? `${cp.cpuRendering.fpMs} ms` : 'N/A'} / ${cp.cpuRendering.layoutShiftCount ?? 'N/A'}`,
    ]);
    if (cp.cpuRendering.layoutCount !== undefined || cp.cpuRendering.scriptDurationMs !== undefined) {
      rows.push([
        'Layouts / Style Recalc',
        `${cp.cpuRendering.layoutCount ?? 'N/A'} (${cp.cpuRendering.layoutDurationMs ?? 'N/A'} ms) / ${cp.cpuRendering.recalcStyleCount ?? 'N/A'} (${cp.cpuRendering.recalcStyleDurationMs ?? 'N/A'} ms)`,
      ]);
      rows.push([
        'Script / V8 Compile / Tasks',
        `${cp.cpuRendering.scriptDurationMs ?? 'N/A'} ms / ${cp.cpuRendering.v8CompileDurationMs ?? 'N/A'} ms / ${cp.cpuRendering.taskDurationMs ?? 'N/A'} ms`,
      ]);
    }
  }
  if (cp?.navigation) {
    rows.push([
      'DCL / Load / Interactive',
      `${cp.navigation.domContentLoadedMs} ms / ${cp.navigation.loadEventMs} ms / ${cp.navigation.domInteractiveMs} ms`,
    ]);
  }
  if (cp?.network) {
    rows.push([
      'Requests / Cached / Transfer',
      `${cp.network.totalRequests} / ${cp.network.cachedRequests} / ${(cp.network.transferBytes / 1024).toFixed(1)} KB`,
    ]);
  }
  if (cp?.dom) {
    rows.push([
      'DOM Nodes / Docs / Frames / Listeners / LayoutObj',
      `${cp.dom.domNodes} / ${cp.dom.documents ?? 'N/A'} / ${cp.dom.frames ?? 'N/A'} / ${cp.dom.jsEventListeners ?? 'N/A'} / ${cp.dom.layoutObjects ?? 'N/A'}`,
    ]);
  }
  if (cp?.memory) {
    rows.push([
      'JS Heap Used / Total',
      `${(cp.memory.jsHeapUsedBytes / (1024 * 1024)).toFixed(2)} MB / ${(cp.memory.jsHeapTotalBytes / (1024 * 1024)).toFixed(2)} MB`,
    ]);
  }
  if (cp?.coverage) {
    rows.push([
      'Unused JS / Unused CSS',
      `${cp.coverage.unusedJsBytes} B of ${cp.coverage.totalJsBytes} B / ${cp.coverage.unusedCssBytes} B of ${cp.coverage.totalCssBytes} B`,
    ]);
  }
  if (cp?.cpuProfile) {
    rows.push([
      'CPU Profile (page JS / samples)',
      `${cp.cpuProfile.totalPageJsMs} ms (${cp.cpuProfile.sampleCount} samples)`,
    ]);
    if (cp.cpuProfile.topScripts && cp.cpuProfile.topScripts.length > 0) {
      const scriptSummary = cp.cpuProfile.topScripts
        .slice(0, 4)
        .map((s) => `${s.url} (${s.selfTimeMs} ms / ${s.selfPct}%)`)
        .join('; ');
      rows.push(['Slowest JS Files', scriptSummary]);
    }
    if (cp.cpuProfile.hotFunctions.length > 0) {
      const topSummary = cp.cpuProfile.hotFunctions
        .slice(0, 5)
        .map((fn) => {
          const line = fn.lineNumber !== undefined ? `:${fn.lineNumber + 1}` : '';
          const via = fn.parentFunctionName ? ` via ${fn.parentFunctionName}` : '';
          return `${fn.functionName}${via} (${fn.selfTimeMs} ms / ${fn.selfPct}%${line})`;
        })
        .join('; ');
      rows.push(['Top CPU Functions', topSummary]);
    }
  }
  return [
    '',
    '| Performance Metric | Value |',
    '| --- | --- |',
    ...rows.map(([k, val]) => `| ${k} | ${escapeMarkdownText(val)} |`),
    '',
  ];
}

function formatPageVitalsHtml(page: ScanReport['pages'][number]): string {
  const md = formatPageVitalsMarkdown(page);
  if (md.length === 0) return '';
  const dataRows = md
    .filter((line) => line.startsWith('| ') && !line.startsWith('| Performance Metric') && !line.startsWith('| ---'))
    .map((line) => {
      const cols = line.slice(2, -2).split(' | ');
      return `<tr><th scope="row">${escapeHtml(cols[0] ?? '')}</th><td>${escapeHtml(cols[1] ?? '')}</td></tr>`;
    })
    .join('');
  return `<table><thead><tr><th>Performance Metric</th><th>Value</th></tr></thead><tbody>${dataRows}</tbody></table>`;
}

export function buildScanReportMarkdown(report: ScanReport): string {
  const pageSummary = summarizeScanPageAttempts(report.pages);
  const lines: string[] = [
    `# Bhramastra Exploratory Scan Report`,
    '',
    `- **Run ID:** \`${escapeMarkdownText(report.run.runId)}\``,
    `- **Schema version:** ${report.schemaVersion}`,
    `- **Mode:** ${report.run.mode}`,
    ...(report.run.quickPreset ? [`- **Quick preset:** ${escapeMarkdownText(report.run.quickPreset)}`] : []),
    `- **Target:** \`${escapeMarkdownText(report.run.sanitizedTarget)}\``,
    `- **Domain Profile:** ${report.run.domainProfileId} (v${escapeMarkdownText(report.run.domainProfileVersion)})`,
    ...(report.run.targetProfileId
      ? [`- **Target Profile:** ${escapeMarkdownText(report.run.targetProfileId)}${report.run.targetProfileVersion ? ` (v${escapeMarkdownText(report.run.targetProfileVersion)})` : ''}`]
      : []),
    `- **Status:** ${report.run.status} (${report.run.completeness})`,
    ...(report.run.terminalReason
      ? [`- **Terminal Reason:** ${escapeMarkdownText(report.run.terminalReason)}`]
      : []),
    `- **Started:** ${formatReportTime(report.run.startedAt)}`,
    `- **Finished:** ${formatReportTime(report.run.finishedAt)}`,
    `- **Generated:** ${formatReportTime(report.generatedAt)}`,
    `- **Duration:** ${report.run.durationMs} ms`,
    '',
    '## Working Summary',
    '',
    pageSummary.summary,
    '',
    `| Metric | Value |`,
    `| --- | --- |`,
    ...summaryRows(report, pageSummary).map(([label, value]) => `| ${label} | ${value} |`),
    '',
    '## Pages Attempted',
    '',
  ];

  if (pageSummary.attempts.length === 0) {
    lines.push('No page attempts recorded.');
  } else {
    lines.push('| URL | Crawl depth | Inspection status | Response status | Duration | Detected issues |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const attempt of pageSummary.attempts) {
      const duration = attempt.status === 'In progress' ? 'In progress' : `${attempt.durationMs} ms`;
      lines.push(
        `| ${escapeMarkdownText(attempt.displayUrl)} | ${attempt.depth} | ${attempt.status} | ${attempt.responseStatus ?? 'Unavailable'} | ${duration} | ${attempt.issueCount} |`
      );
    }
  }
  lines.push('', '## Issues Detected');

  if (report.issues.length === 0) {
    lines.push('No issues detected.');
  } else {
    lines.push('| Severity | Category | Page | Target | Evidence | Count |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const issue of report.issues) {
      const sev = (issue.severity ?? 'low').toUpperCase();
      const cat = issue.category ?? 'DOMAIN_RULE_VIOLATION';
      lines.push(
        `| ${sev} | ${cat} | ${escapeMarkdownText(describeIssuePages(issue))} | ${escapeMarkdownText(issue.target)} | ${formatMarkdownEvidence(issue.evidence)} | ${issue.occurrenceCount} |`
      );
    }
  }

  lines.push('');
  lines.push('## Coverage & Restrictions');
  if (report.coverageDetails.length === 0) {
    lines.push('No skipped or restricted coverage limits recorded.');
  } else {
    lines.push('| Outcome | Page | Check or reason | Target | Expected | Observed | Count |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const entry of report.coverageDetails) {
      const labels = [
        entry.checkRuleId && scanCheckLabel(entry.checkRuleId),
        entry.reasonCode && `${scanCoverageLabel(entry.reasonCode)} (${entry.reasonCode})`,
      ].filter(Boolean).join(' · ');
      lines.push(
        `| ${entry.status === 'LIMIT' ? 'Coverage limit' : entry.status} | ${escapeMarkdownText(entry.pageUrl ?? 'Run-level event')} | ${escapeMarkdownText(labels)} | ${escapeMarkdownText(entry.target ?? '—')} | ${escapeMarkdownText(entry.expected ?? '—')} | ${escapeMarkdownText(entry.observed)} | ${entry.count} |`
      );
    }
  }

  lines.push('', '## Page Results');
  if (report.pages.length === 0) {
    lines.push('No page results recorded.');
  }
  for (const page of report.pages) {
    lines.push(
      '',
      `### ${escapeMarkdownText(page.pageId)}`,
      '',
      `- **URL:** ${escapeMarkdownText(page.displayUrl)}`,
      ...(page.requestedUrl && page.requestedUrl !== page.displayUrl
        ? [`- **Requested URL:** ${escapeMarkdownText(page.requestedUrl)}`]
        : []),
      `- **Source page:** ${escapeMarkdownText(page.sourcePageUrl ?? page.sourcePageId ?? '—')}`,
      `- **Depth:** ${page.depth}`,
      `- **Inspection:** ${page.kind === 'link_probe' ? 'Link probe · ' : ''}${INSPECTION_LABELS[page.inspectionScope]}`,
      `- **HTTP status:** ${page.responseStatus ?? 'Unavailable'}`,
      `- **Started:** ${formatReportTime(page.startedAt)}`,
      `- **Duration:** ${page.durationMs} ms`,
      `- **Checks:** ${pageCheckSummary(page)}`,
      ...formatPageVitalsMarkdown(page),
      ''
    );
    if (page.outcomes.length === 0) {
      lines.push('No checks completed.');
    } else {
      lines.push('| Rule | Check | Outcome | Category | Severity | Target | Evidence | Count |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
      for (const outcome of page.outcomes) {
        lines.push(
          `| ${escapeMarkdownText(scanCheckLabel(outcome.ruleId))} | ${outcome.checkType} | ${outcome.status} | ${outcome.category ?? '—'} | ${outcome.severity ?? '—'} | ${escapeMarkdownText(outcome.target)} | ${formatMarkdownEvidence(outcome.evidence)} | ${outcome.occurrenceCount} |`
        );
      }
    }
    if (page.coverageEvents.length > 0) {
      lines.push('', '| Coverage reason | Target | Count | Details |', '| --- | --- | --- | --- |');
      for (const event of page.coverageEvents) {
        const description = describeScanCoverage({
          reasonCode: event.code,
          count: event.count,
          observed: event.message,
        });
        lines.push(
          `| ${escapeMarkdownText(scanCoverageLabel(event.code))} | ${event.target ? escapeMarkdownText(event.target) : '—'} | ${event.count} | ${escapeMarkdownText(description)} |`
        );
      }
    }
  }

  return lines.join('\n');
}

export function buildScanReportHtml(report: ScanReport): string {
  const pageSummary = summarizeScanPageAttempts(report.pages);
  const attemptedPages = pageSummary.attempts.length === 0
    ? '<p>No page attempts recorded.</p>'
    : `<table><thead><tr><th>URL</th><th>Crawl depth</th><th>Inspection status</th><th>Response status</th><th>Duration</th><th>Detected issues</th></tr></thead><tbody>
      ${pageSummary.attempts.map((attempt) => {
        const duration = attempt.status === 'In progress' ? 'In progress' : `${attempt.durationMs} ms`;
        return `<tr><th scope="row"><code>${escapeHtml(attempt.displayUrl)}</code></th><td>${attempt.depth}</td><td>${attempt.status}</td><td>${attempt.responseStatus ?? 'Unavailable'}</td><td>${duration}</td><td>${attempt.issueCount}</td></tr>`;
      }).join('')}
      </tbody></table>`;
  const issuesRows =
    report.issues.length === 0
      ? '<p>No issues detected.</p>'
      : `<table><thead><tr><th>Severity</th><th>Category</th><th>Page</th><th>Target</th><th>Details</th><th>Count</th></tr></thead><tbody>${report.issues
          .map((issue) => {
            const detail = [issue.evidence.expected, issue.evidence.observed]
              .filter(Boolean)
              .join(' — ');
            return `<tr><td><span class="chip c-${issue.severity ?? 'low'}">${escapeHtml((issue.severity ?? 'low').toUpperCase())}</span></td><td>${escapeHtml(issue.category ?? '')}</td><td>${escapeHtml(describeIssuePages(issue))}</td><td><code>${escapeHtml(issue.target)}</code></td><td>${escapeHtml(detail)}</td><td>${issue.occurrenceCount}</td></tr>`;
          })
          .join('')}</tbody></table>`;

  const coverageRows =
    report.coverageDetails.length === 0
      ? '<p>No skipped or restricted coverage limits recorded.</p>'
      : `<ul>${report.coverageDetails.map((entry) => {
          const reason = entry.reasonCode ? scanCoverageLabel(entry.reasonCode) : 'Check outcome';
          const status = entry.status === 'LIMIT' ? 'Coverage limit' : entry.status;
          return `<li><strong>${escapeHtml(reason)}</strong> · ${escapeHtml(status)} · ${entry.count}
            <br>Page: <code>${escapeHtml(entry.pageUrl ?? 'Run-level event')}</code>
            ${entry.checkRuleId ? `<br>Check: ${escapeHtml(scanCheckLabel(entry.checkRuleId))}` : ''}
            ${entry.target ? `<br>Target: <code>${escapeHtml(entry.target)}</code>` : ''}
            ${entry.expected ? `<br>Expected: ${escapeHtml(entry.expected)}` : ''}
            <br>Observed: ${escapeHtml(entry.observed)}</li>`;
        }).join('')}</ul>`;

  const pageRows = report.pages.length === 0
    ? '<p>No page results recorded.</p>'
    : report.pages.map((page, index) => {
        const outcomes = page.outcomes.map((outcome) => {
          const evidence = [
            outcome.evidence.expected && `Expected: ${outcome.evidence.expected}`,
            outcome.evidence.observed && `Observed: ${outcome.evidence.observed}`,
            outcome.evidence.statusCode !== undefined && `HTTP ${outcome.evidence.statusCode}`,
            outcome.evidence.method,
            outcome.evidence.errorClass,
            outcome.evidence.detail,
          ].filter(Boolean).join(' · ');
          return `<tr><td>${escapeHtml(scanCheckLabel(outcome.ruleId))}</td><td>${escapeHtml(outcome.status)}</td><td><code>${escapeHtml(outcome.target)}</code></td><td>${escapeHtml(evidence || '—')}</td><td>${outcome.occurrenceCount}</td></tr>`;
        }).join('');
        return `<details${index === 0 ? ' open' : ''}><summary><strong>${escapeHtml(page.displayUrl)}</strong>
          · ${page.kind === 'link_probe' ? 'Link probe · ' : ''}${escapeHtml(INSPECTION_LABELS[page.inspectionScope])}
          · ${page.responseStatus != null ? `HTTP ${page.responseStatus}` : 'HTTP status unavailable'}
          · ${escapeHtml(pageCheckSummary(page))}</summary>
          ${page.requestedUrl && page.requestedUrl !== page.displayUrl ? `<p>Requested URL: <code>${escapeHtml(page.requestedUrl)}</code></p>` : ''}
          ${page.sourcePageUrl ? `<p>Discovered from: <code>${escapeHtml(page.sourcePageUrl)}</code></p>` : ''}
          <p>Depth: ${page.depth} · Duration: ${page.durationMs} ms</p>
          ${formatPageVitalsHtml(page)}
          ${outcomes ? `<table><thead><tr><th>Check</th><th>Outcome</th><th>Target</th><th>Evidence</th><th>Count</th></tr></thead><tbody>${outcomes}</tbody></table>` : '<p>No check results recorded for this attempt.</p>'}
          </details>`;
      }).join('');

  const header = brandHeader({
    title: 'Exploratory Scan Report',
    subtitle: report.run.sanitizedTarget,
    meta: [
      report.run.mode === 'quick' ? 'Quick audit' : 'Deep scan',
      `Domain: ${report.run.domainProfileId}`,
      `Status: ${report.run.status} (${report.run.completeness})`,
      formatReportDate(report.generatedAt),
      `Run ${report.run.runId.slice(0, 8)}`,
    ],
  });

  const evidence = `<section><h2>Appendix: evidence</h2>
  <p class="note">The sections below hold the full evidence behind the summary, for the people who fix the issues.</p></section>
  <section><h2>Working Summary</h2>
  <p>${escapeHtml(pageSummary.summary)}</p>
  <table><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody>
  ${summaryRows(report, pageSummary).map(([label, value]) => `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(String(value))}</td></tr>`).join('')}
  </tbody></table></section>
  <section><h2>Pages Attempted</h2>
  ${attemptedPages}</section>
  <section><h2>Page Results</h2>
  ${pageRows}</section>
  <section><h2>Issues Detected</h2>
  ${issuesRows}</section>
  <section><h2>Coverage &amp; Restrictions</h2>
  ${coverageRows}</section>`;
  const body = `${reportPages([
    { id: 'summary', title: 'Summary', html: buildManagementSummaryHtml(report) },
    { id: 'categories', title: 'Issues by category', html: buildIssuesByCategoryHtml(report) },
    { id: 'evidence', title: 'Full evidence', html: evidence },
  ])}
  ${brandFooter(`Run ${report.run.runId} · schema ${report.schemaVersion}`)}`;

  return htmlDocument({ title: 'Bhramastra Scan Report', header, body, script: REPORT_PAGES_SCRIPT });
}
