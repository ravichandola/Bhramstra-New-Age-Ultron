import { escapeHtml } from '../exporters/brandHtml';
import type { IssueCategory, IssueSeverity, ScanIssue, ScanReport } from './contracts';
import { scanCheckLabel, scanCoverageLabel } from './reportDetails';

/** What a finding group means to someone who does not read DOM selectors, and what to do first. */
const AREAS: Record<IssueCategory, { area: string; impact: string; action: string }> = {
  HTTP_ERROR: {
    area: 'Errors and availability',
    impact: 'Visitors may reach an error page or a request that fails, so a journey can stop.',
    action: 'Check the server logs for this route or endpoint, then fix it or redirect it.',
  },
  CONSOLE_ERROR: {
    area: 'Script errors',
    impact: 'A script error can leave part of the page broken without any visible message.',
    action: 'Open the page with the browser console, reproduce the error at the listed location and fix it.',
  },
  BROKEN_IMAGE: {
    area: 'Broken images',
    impact: 'Missing images make the page look unfinished and can hide product or brand content.',
    action: 'Check that the image URL still exists and is served with the right content type.',
  },
  DEAD_BUTTON: {
    area: 'Controls that do nothing',
    impact: 'A control that does not respond can block a user from completing a task.',
    action: 'Reproduce the click manually and confirm the handler runs and the page reacts.',
  },
  DOMAIN_RULE_VIOLATION: {
    area: 'Business rules',
    impact: 'A rule for this kind of site is not met, such as a missing label, price or required element.',
    action: 'Compare the page with the expected rule below and correct the content or markup.',
  },
  PERFORMANCE_BUDGET: {
    area: 'Performance',
    impact: 'A heavy or unstable page feels slow and can lose visitors, mostly on phones.',
    action: 'Reduce the listed cost (page size, scripts, layout shifts) and run the scan again.',
  },
  BROWSER_ISSUE: {
    area: 'Browser-reported issues',
    impact: 'Chrome itself flagged a policy, cookie, mixed-content or deprecation problem.',
    action: 'Follow the browser message; these usually become hard failures in later Chrome versions.',
  },
  NETWORK_BUDGET: {
    area: 'Network payload',
    impact: 'Large, uncompressed or uncached responses cost visitors time and data.',
    action: 'Enable compression and caching for the listed response, or make it smaller.',
  },
  SECURITY_HEADER: {
    area: 'Security headers',
    impact: 'A missing protective header leaves the site more exposed to common web attacks.',
    action: 'Add the missing response header at the server or CDN; it needs no application change.',
  },
  A11Y_VIOLATION: {
    area: 'Accessibility',
    impact: 'People using screen readers or a keyboard may not be able to use this element.',
    action: 'Give the element an accessible name or correct structure, then retest with a screen reader.',
  },
  FAULT_HANDLING: {
    area: 'Resilience to failing APIs',
    impact: 'When a backend call fails the page may crash or go blank without telling the user.',
    action: 'Handle the failed call: show an error message and keep the rest of the page usable.',
  },
  SLOW_NETWORK: {
    area: 'Slow connections',
    impact: 'On a slow mobile connection the page may load late, stay stuck or jump around.',
    action: 'Reduce what the page needs before it shows content, and reserve space for late content.',
  },
  OFFLINE_HANDLING: {
    area: 'Connection loss',
    impact: 'If the connection drops, the page may break or lose content without warning the user.',
    action: 'Catch the failed request, keep the content on screen and tell the user they are offline.',
  },
};

const FALLBACK_AREA = {
  area: 'Other findings',
  impact: 'The scan observed behaviour that did not meet its expectation.',
  action: 'Reproduce it on the affected page and fix the cause.',
};

const SEVERITY_LABEL: Record<IssueSeverity, string> = { high: 'High', medium: 'Medium', low: 'Low' };
const MAX_PRIORITY_ROWS = 10;

function areaFor(issue: ScanIssue) {
  return (issue.category && AREAS[issue.category]) || FALLBACK_AREA;
}

function severityOf(issue: ScanIssue): IssueSeverity {
  return issue.severity ?? 'low';
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

export function formatReportDate(timestamp: number | null | undefined): string {
  if (timestamp == null) return '—';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export type RiskLevel = 'high' | 'medium' | 'low' | 'none';

const RISK_LABEL: Record<RiskLevel, string> = { high: 'High risk', medium: 'Medium risk', low: 'Low risk', none: 'No risk found' };

export interface Verdict {
  risk: RiskLevel;
  level: 'high' | 'med' | 'low' | 'ok';
  icon: string;
  headline: string;
  detail: string;
}

/** One plain statement of where the site stands. Counts only what the scan evaluated, and says so when the run was partial. */
export function computeVerdict(report: ScanReport): Verdict {
  const counts = severityCounts(report.issues);
  const partial = report.run.completeness !== 'complete';
  const partialNote = partial
    ? ` The scan was ${report.run.completeness}, so parts of the site were not checked (see "What was not tested").`
    : '';
  if (counts.high > 0) {
    return {
      risk: 'high', level: 'high', icon: '!',
      headline: 'Action required',
      detail: `${counts.high} high-severity ${counts.high === 1 ? 'issue needs' : 'issues need'} attention before this is released.${partialNote}`,
    };
  }
  if (counts.medium > 0) {
    return {
      risk: 'medium', level: 'med', icon: '!',
      headline: 'Needs attention',
      detail: `${counts.medium} medium-severity ${counts.medium === 1 ? 'issue was' : 'issues were'} found; none are high severity.${partialNote}`,
    };
  }
  if (counts.low > 0) {
    return {
      risk: 'low', level: 'low', icon: 'i',
      headline: 'Minor issues only',
      detail: `${counts.low} low-severity ${counts.low === 1 ? 'issue was' : 'issues were'} found.${partialNote}`,
    };
  }
  if (report.summary.passedChecks === 0) {
    return {
      risk: 'none', level: 'low', icon: 'i',
      headline: 'Nothing evaluated',
      detail: `No check passed or failed, so there is no result to report.${partialNote}`,
    };
  }
  return {
    risk: 'none', level: 'ok', icon: '✓',
    headline: 'No issues found',
    detail: `No issue was found in the ${report.summary.passedChecks} checks that ran.${partialNote}`,
  };
}

export interface Confidence {
  level: 'high' | 'medium' | 'low';
  reason: string;
}

/** How far the rating can be trusted: it only reflects what the scan actually reached and evaluated. */
export function computeConfidence(report: ScanReport): Confidence {
  const s = report.summary;
  if (report.run.completeness !== 'complete') {
    return { level: 'low', reason: `The scan was ${report.run.completeness}, so part of the site was never checked.` };
  }
  if (s.passedChecks + s.failedChecks === 0) {
    return { level: 'low', reason: 'No check was evaluated, so there is nothing to base a rating on.' };
  }
  if (s.attemptedPages > 0 && s.inspectedPages / s.attemptedPages < 0.5) {
    return { level: 'low', reason: `Only ${s.inspectedPages} of ${s.attemptedPages} attempted pages could be inspected.` };
  }
  const gaps = s.skippedChecks + s.restrictedChecks;
  if (gaps > 0 || report.coverageDetails.length > 0) {
    return { level: 'medium', reason: `${plural(gaps || report.coverageDetails.length, 'check')} could not be fully evaluated (see "What was not tested").` };
  }
  return { level: 'high', reason: 'The scan finished and every attempted check was evaluated.' };
}

/** The few findings that set the rating, worst first, so the reader sees why it is not lower. */
function riskDrivers(report: ScanReport): string[] {
  const rank: Record<IssueSeverity, number> = { high: 0, medium: 1, low: 2 };
  const groups = new Map<string, { sev: IssueSeverity; count: number }>();
  for (const issue of report.issues) {
    const key = `${areaFor(issue).area}|${severityOf(issue)}`;
    const hit = groups.get(key);
    if (hit) hit.count += 1;
    else groups.set(key, { sev: severityOf(issue), count: 1 });
  }
  return [...groups.entries()]
    .sort((a, b) => rank[a[1].sev] - rank[b[1].sev] || b[1].count - a[1].count)
    .slice(0, 4)
    .map(([key, { sev, count }]) => `${plural(count, `${SEVERITY_LABEL[sev].toLowerCase()}-severity issue`)} in ${key.split('|')[0]!.toLowerCase()}`);
}

const RISK_ORDER: RiskLevel[] = ['none', 'low', 'medium', 'high'];

function riskGauge(report: ScanReport, verdict: Verdict): string {
  const conf = computeConfidence(report);
  const drivers = riskDrivers(report);
  const steps = RISK_ORDER.map((level) =>
    `<div class="step${level === verdict.risk ? ` on r-${level}` : ''}">${escapeHtml(level === 'none' ? 'None' : SEVERITY_LABEL[level])}</div>`
  ).join('');
  return `<div class="card riskbox">
<div class="rhead"><h3>Overall risk</h3><span class="rbadge r-${verdict.risk}">${escapeHtml(RISK_LABEL[verdict.risk])}</span></div>
<div class="scale" role="img" aria-label="Risk scale: ${escapeHtml(RISK_LABEL[verdict.risk])}">${steps}</div>
${drivers.length ? `<p class="note" style="margin:10px 0 4px"><b>Why this rating</b></p><ul class="drivers">${drivers.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>` : ''}
<p class="note" style="margin:8px 0 0"><span class="chip c-${conf.level === 'high' ? 'pass' : conf.level === 'medium' ? 'medium' : 'high'}">Confidence: ${conf.level}</span> ${escapeHtml(conf.reason)}</p>
<p class="note" style="margin:8px 0 0">How it is set: High risk if any high-severity issue was found, Medium if the worst is medium, Low if only low-severity issues were found. It reflects only what this scan reached.</p>
</div>`;
}

/** Area by severity counts, shaded by how bad the cell is, to show where the risk concentrates. */
function riskHeatmap(report: ScanReport): string {
  if (report.issues.length === 0) return '';
  const rows = new Map<string, Record<IssueSeverity, number>>();
  for (const issue of report.issues) {
    const name = areaFor(issue).area;
    const row = rows.get(name) ?? { high: 0, medium: 0, low: 0 };
    row[severityOf(issue)] += 1;
    rows.set(name, row);
  }
  const weight = (r: Record<IssueSeverity, number>) => r.high * 100 + r.medium * 10 + r.low;
  const body = [...rows.entries()]
    .sort((a, b) => weight(b[1]) - weight(a[1]))
    .map(([name, r]) => {
      const cell = (sev: IssueSeverity) => `<td class="hm ${r[sev] > 0 ? `h-${sev}` : 'h-0'}">${r[sev] || '·'}</td>`;
      return `<tr><th scope="row">${escapeHtml(name)}</th>${cell('high')}${cell('medium')}${cell('low')}<td>${r.high + r.medium + r.low}</td></tr>`;
    })
    .join('');
  return `<div class="card"><h3>Risk heatmap</h3><table class="heat"><thead><tr><th>Area</th><th>High</th><th>Medium</th><th>Low</th><th>Total</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function severityCounts(issues: ScanIssue[]): Record<IssueSeverity, number> {
  const counts: Record<IssueSeverity, number> = { high: 0, medium: 0, low: 0 };
  for (const issue of issues) counts[severityOf(issue)] += 1;
  return counts;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function kpiCards(report: ScanReport): string {
  const s = report.summary;
  const counts = severityCounts(report.issues);
  const cards: [string, string, string][] = [
    [String(report.issues.length), 'Issues found', `${counts.high} high · ${counts.medium} medium · ${counts.low} low`],
    [s.passRatePct === null ? '—' : `${s.passRatePct}%`, 'Checks passed', `${s.passedChecks} passed · ${s.failedChecks} failed`],
    [`${s.inspectedPages}/${s.attemptedPages}`, 'Pages inspected', s.restrictedPages > 0 ? `${s.restrictedPages} restricted` : 'of pages attempted'],
    [String(s.passedChecks + s.failedChecks + s.skippedChecks + s.restrictedChecks), 'Checks run', `${s.skippedChecks} skipped · ${s.restrictedChecks} restricted`],
    [formatDuration(report.run.durationMs), 'Scan time', report.run.mode === 'quick' ? 'Quick audit' : 'Deep scan'],
  ];
  return `<div class="kpis">${cards
    .map(([n, label, sub]) => `<div class="kpi"><div class="n">${escapeHtml(n)}</div><div class="l">${escapeHtml(label)}</div><div class="s">${escapeHtml(sub)}</div></div>`)
    .join('')}</div>`;
}

function riskOverview(report: ScanReport): string {
  const counts = severityCounts(report.issues);
  const total = report.issues.length;
  const bar = total === 0
    ? '<div class="bar"></div>'
    : `<div class="bar" role="img" aria-label="${counts.high} high, ${counts.medium} medium, ${counts.low} low">${
        (['high', 'medium', 'low'] as const)
          .filter((sev) => counts[sev] > 0)
          .map((sev) => `<i style="width:${(counts[sev] / total) * 100}%;background:var(--${sev === 'medium' ? 'med' : sev})"></i>`)
          .join('')}</div>`;
  const legend = `<div class="legend">${(['high', 'medium', 'low'] as const)
    .map((sev) => `<span><span class="sw" style="background:var(--${sev === 'medium' ? 'med' : sev})"></span><b>${counts[sev]}</b> ${SEVERITY_LABEL[sev]}</span>`)
    .join('')}</div>`;

  const byArea = new Map<string, { count: number; worst: IssueSeverity }>();
  const rank: Record<IssueSeverity, number> = { high: 0, medium: 1, low: 2 };
  for (const issue of report.issues) {
    const name = areaFor(issue).area;
    const current = byArea.get(name);
    const sev = severityOf(issue);
    if (!current) byArea.set(name, { count: 1, worst: sev });
    else {
      current.count += 1;
      if (rank[sev] < rank[current.worst]) current.worst = sev;
    }
  }
  const areaRows = [...byArea.entries()]
    .sort((a, b) => rank[a[1].worst] - rank[b[1].worst] || b[1].count - a[1].count)
    .map(([name, { count, worst }]) => `<div class="area"><span>${escapeHtml(name)}</span><span><span class="chip c-${worst}">${SEVERITY_LABEL[worst]}</span> ${plural(count, 'issue')}</span></div>`)
    .join('');

  return `<div class="two">
<div class="card"><h3>Issues by severity</h3>${bar}${legend}</div>
<div class="card"><h3>Where the problems are</h3>${areaRows || '<p class="empty">No issues in any area.</p>'}</div>
</div>`;
}

/** A path for a page of the scanned site, the full address for anything else. */
function shortAddress(report: ScanReport, address: string): string {
  const origin = report.run.origin;
  return origin && address.startsWith(`${origin}/`) ? address.slice(origin.length) : address;
}

/** The same problem on several elements or with different numbers reads as one line. */
function problemTitle(report: ScanReport, issue: ScanIssue): string {
  const observed = issue.evidence.observed ?? scanCheckLabel(issue.ruleId);
  const titles: Record<string, string> = {
    'ax-name': 'A control has no accessible name',
    'ax-image-alt': 'An image or icon has no text alternative',
    'ax-heading': 'Heading levels are skipped',
    'perf-unused-css': 'Much of the CSS is unused',
    'perf-unused-js': 'Much of the JavaScript is unused',
    'perf-dom-size': 'The page has too many elements',
    'perf-event-listeners': 'The page has too many event listeners',
  };
  if (issue.ruleId === 'network-asset-budget') return /took/.test(observed) ? 'Slow request' : 'Large response';
  if (issue.category === 'HTTP_ERROR' && issue.evidence.statusCode !== undefined) {
    return `${shortAddress(report, issue.target)} returns HTTP ${issue.evidence.statusCode}`;
  }
  return titles[issue.ruleId] ?? observed;
}

/**
 * Findings the scan probably caused itself by blocking an outside address. Empty when it blocked nothing that
 * explains the finding.
 */
function scanSideEffect(report: ScanReport, issue: ScanIssue): string {
  const blocked = report.coverageDetails.filter((entry) => entry.reasonCode === 'blocked_request').map((entry) => entry.target ?? '');
  if (issue.category === 'BROKEN_IMAGE') {
    const image = /https?:\/\/[^\s/]+/.exec(issue.evidence.observed ?? '')?.[0];
    if (image && blocked.some((target) => target.startsWith(`${image}/`))) return 'the scan blocked the server this image comes from';
  }
  if (/StylesheetLoadingIssue/.test(issue.evidence.observed ?? '') && blocked.some((target) => /\.css|fonts\.googleapis/.test(target))) {
    return 'the scan blocked an outside stylesheet';
  }
  return '';
}

interface Problem {
  title: string;
  severity: IssueSeverity;
  area: { area: string; impact: string; action: string };
  sideEffect: string;
  pages: string[];
  issues: ScanIssue[];
}

const SEVERITY_RANK: Record<IssueSeverity, number> = { high: 0, medium: 1, low: 2 };

const pagesOfIssue = (report: ScanReport, issue: ScanIssue): string[] =>
  (issue.affectedPages?.length ? issue.affectedPages : [issue.pageUrl]).map((page) => shortAddress(report, page));

function problemsOf(report: ScanReport): Problem[] {
  const groups = new Map<string, Problem>();
  for (const issue of report.issues) {
    const area = areaFor(issue);
    const title = problemTitle(report, issue);
    const key = `${area.area}|${title}`;
    const problem = groups.get(key) ?? { title, severity: severityOf(issue), area, sideEffect: scanSideEffect(report, issue), pages: [], issues: [] };
    if (SEVERITY_RANK[severityOf(issue)] < SEVERITY_RANK[problem.severity]) problem.severity = severityOf(issue);
    problem.pages = [...new Set([...problem.pages, ...pagesOfIssue(report, issue)])].sort();
    problem.issues.push(issue);
    groups.set(key, problem);
  }
  // Within one severity, something that fails comes before something that is only heavy or unlabelled.
  const broken = (problem: Problem) => (problem.issues.some((issue) => issue.category === 'HTTP_ERROR' || issue.category === 'CONSOLE_ERROR') ? 0 : 1);
  return [...groups.values()].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || broken(a) - broken(b) || b.pages.length - a.pages.length);
}

const chip = (severity: IssueSeverity) => `<span class="chip c-${severity}">${SEVERITY_LABEL[severity]}</span>`;
const pageChips = (pages: string[]) => pages.map((page) => `<span class="pg">${escapeHtml(page)}</span>`).join('');

function priorityIssues(report: ScanReport): string {
  const problems = problemsOf(report).filter((problem) => !problem.sideEffect);
  if (problems.length === 0) {
    return '<div class="card"><p class="empty">No issues were found in the checks that ran.</p></div>';
  }
  const shown = problems.slice(0, MAX_PRIORITY_ROWS);
  const rest = problems.length - shown.length;
  const inspected = new Set(report.pages.map((page) => shortAddress(report, page.displayUrl))).size;
  const where = (pages: string[]) => {
    if (inspected > 3 && pages.length >= inspected * 0.8) return `Almost every page (${pages.length})`;
    const listed = pages.slice(0, 3).map((page) => `<code>${escapeHtml(page)}</code>`).join(', ');
    return pages.length > 3 ? `${listed} and ${pages.length - 3} more` : listed;
  };
  return `<div class="card"><table><thead><tr><th>Priority</th><th>Issue</th><th>Where</th><th>Suggested next step</th></tr></thead><tbody>${shown
    .map((problem) => `<tr><td>${chip(problem.severity)}</td><td>${escapeHtml(problem.title)}</td><td>${where(problem.pages)}</td><td>${escapeHtml(problem.area.action)}</td></tr>`)
    .join('')}</tbody></table>${rest > 0 ? `<p class="note">${plural(rest, 'more problem')} under "Issues by category".</p>` : ''}</div>`;
}

function sideEffects(report: ScanReport): string {
  const problems = problemsOf(report).filter((problem) => problem.sideEffect);
  if (problems.length === 0) return '';
  return `<section><h2>Probably not defects</h2><div class="card"><ul>${problems
    .map((problem) => `<li><strong>${escapeHtml(problem.title)}</strong>: ${escapeHtml(problem.sideEffect)}. Confirm in a normal browser.</li>`)
    .join('')}</ul></div></section>`;
}

function pagesChecked(report: ScanReport): string {
  const pages = [...new Set(report.pages.map((page) => shortAddress(report, page.displayUrl)))].sort();
  if (pages.length === 0) return '';
  const moved = report.pages
    .filter((page) => page.requestedUrl && page.requestedUrl !== page.displayUrl)
    .map((page) => `<li><code>${escapeHtml(shortAddress(report, page.requestedUrl!))}</code> opened <code>${escapeHtml(shortAddress(report, page.displayUrl))}</code></li>`);
  return `<section><h2>Pages checked<small>${plural(pages.length, 'page')}</small></h2><div class="card">${pageChips(pages)}${moved.length ? `<p class="note">Redirected:</p><ul>${moved.join('')}</ul>` : ''}</div></section>`;
}

const anchorOf = (area: string) => `area-${area.toLowerCase().replace(/[^a-z]+/g, '-')}`;

/** Every issue under its category, each problem with the pages it was found on. */
export function buildIssuesByCategoryHtml(report: ScanReport): string {
  const problems = problemsOf(report);
  if (problems.length === 0) return '<section><h2>Issues by category</h2><div class="card"><p class="empty">No issues in any area.</p></div></section>';
  const areas = new Map<string, Problem[]>();
  for (const problem of problems) areas.set(problem.area.area, [...(areas.get(problem.area.area) ?? []), problem]);
  const rows = [...areas].map(([name, list]) => {
    const count = list.reduce((sum, problem) => sum + problem.issues.length, 0);
    const pages = new Set(list.flatMap((problem) => problem.pages)).size;
    return `<tr><th scope="row"><a href="#${anchorOf(name)}">${escapeHtml(name)}</a></th><td>${chip(list[0]!.severity)}</td><td>${count}</td><td>${pages}</td></tr>`;
  });
  const sections = [...areas].map(([name, list]) => `<div class="card" id="${anchorOf(name)}"><h3>${escapeHtml(name)}</h3><p class="note">${escapeHtml(list[0]!.area.impact)}</p>${list
    .map((problem) => `<div class="problem"><h4>${chip(problem.severity)} ${escapeHtml(problem.title)}</h4>
<p><strong>Found on ${plural(problem.pages.length, 'page')}:</strong> ${pageChips(problem.pages)}</p>
${problem.sideEffect ? `<p class="note">Probably not a defect: ${escapeHtml(problem.sideEffect)}.</p>` : `<p class="note">Next step: ${escapeHtml(problem.area.action)}</p>`}
<details><summary>Show ${plural(problem.issues.length, 'finding')}</summary><table><thead><tr><th>Element or address</th><th>What the scan saw</th><th>Pages</th></tr></thead><tbody>${problem.issues
      .map((issue) => `<tr><td><code>${escapeHtml(shortAddress(report, issue.target))}</code></td><td>${escapeHtml([issue.evidence.observed, issue.evidence.detail].filter(Boolean).join(' '))}</td><td>${escapeHtml(pagesOfIssue(report, issue).join(', '))}</td></tr>`)
      .join('')}</tbody></table></details></div>`)
    .join('')}</div>`);
  return `<section><h2>Where the problems are</h2><div class="card"><table><thead><tr><th>Category</th><th>Highest severity</th><th>Issues</th><th>Pages</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>${sections.join('')}</section>`;
}

/** Groups what could not be tested, so management sees the blind spots next to the findings. */
function notTested(report: ScanReport): string {
  const groups = new Map<string, number>();
  for (const entry of report.coverageDetails) {
    const label = entry.reasonCode ? scanCoverageLabel(entry.reasonCode) : 'Check not evaluated';
    groups.set(label, (groups.get(label) ?? 0) + Math.max(1, entry.count));
  }
  if (groups.size === 0) {
    return '<div class="card"><p class="empty">Nothing was skipped or restricted in this run.</p></div>';
  }
  const rows = [...groups.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => `<tr><td>${escapeHtml(label)}</td><td>${count}</td></tr>`)
    .join('');
  return `<div class="card"><p class="note" style="margin-top:0">These limits mean the result above does not cover everything on the site. Details are in the appendix.</p>
<table><thead><tr><th>Reason</th><th>Times</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** The part of the report written for a manager: verdict, numbers, priorities and blind spots. */
export function buildManagementSummaryHtml(report: ScanReport): string {
  const verdict = computeVerdict(report);
  return `<section>
<div class="card verdict v-${verdict.level}"><div class="dot" aria-hidden="true">${escapeHtml(verdict.icon)}</div>
<div><h2>${escapeHtml(verdict.headline)}</h2><p>${escapeHtml(verdict.detail)}</p></div></div>
${kpiCards(report)}
</section>
<section><h2>Risk overview</h2>${riskGauge(report, verdict)}<div style="height:14px"></div>${riskOverview(report)}<div style="height:14px"></div>${riskHeatmap(report)}</section>
<section><h2>Priority issues<small>what to fix first</small></h2>${priorityIssues(report)}</section>
${sideEffects(report)}
<section><h2>What was not tested</h2>${notTested(report)}</section>
${pagesChecked(report)}`;
}
