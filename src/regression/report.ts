import { brandFooter, brandHeader, escapeHtml, htmlDocument } from '../exporters/brandHtml';
import { lowCoverage } from './coverage';
import { diffRuns } from './runModel';
import type { ArtifactRef, ExecutedStep, RegressionResult, RegressionRun } from './types';

/** What the failing spec saved next to its screenshot (context.json). Text only. */
export interface EvidenceContext {
  url?: string;
  pages?: string[];
  error?: string;
  aria?: string;
  consoleErrors?: string[];
  failedRequests?: string[];
}

export interface ReportInput {
  run: RegressionRun;
  suiteName: string;
  /** The run before this one in the same suite, for "what changed". */
  previous?: RegressionRun;
  /** Embeddable screenshots by artifact path (already JPEG, about 1280 px wide). */
  screenshots?: Record<string, string>;
  /** Evidence by test case id. */
  contexts?: Record<string, EvidenceContext>;
  /** Most screenshots to embed; the rest are linked by path. */
  maxEmbedded?: number;
  generatedAt?: Date;
}

export const MAX_EMBEDDED_SCREENSHOTS = 20;

const fmtMs = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 100));

export function totalCoverage(results: readonly RegressionResult[]): { steps: number; asserted: number } {
  return results.reduce((acc, r) => ({ steps: acc.steps + (r.coverage?.steps ?? 0), asserted: acc.asserted + (r.coverage?.asserted ?? 0) }), { steps: 0, asserted: 0 });
}

/** The screenshot to show for a test: the first failed attempt's first screenshot. */
export function primaryScreenshot(result: Pick<RegressionResult, 'artifacts'>): ArtifactRef | undefined {
  return [...result.artifacts].filter((a) => a.kind === 'screenshot').sort((a, b) => a.attempt - b.attempt || a.path.localeCompare(b.path))[0];
}

/** What a step's result means in words: a check says whether it held, an action whether it was done. */
export function stepResultText(step: ExecutedStep): string {
  if (step.status === 'not-run') return 'Not run';
  if (step.status === 'not-taken') return 'Other branch';
  if (step.type === 'check') return step.status === 'passed' ? 'Verified' : 'Not met';
  if (step.type === 'safety') return step.status === 'passed' ? 'No problem found' : 'Problems found';
  return step.status === 'passed' ? 'Done' : 'Failed';
}

/** One line per step, for plain-text outputs: result, what it did, the data, what was expected. */
export function stepLines(steps: readonly ExecutedStep[] | undefined): string[] {
  return (steps ?? []).map((s) => {
    const parts = [`${stepResultText(s)}: ${s.action ?? s.title}`];
    if (s.data) parts.push(`data: ${s.data}`);
    if (s.verify) parts.push(`checks: ${s.verify}`);
    if (s.expected) parts.push(`expected: ${s.expected}`);
    return `${parts.join(' | ')}${s.durationMs !== undefined ? ` (${fmtMs(s.durationMs)})` : ''}`;
  });
}

// ---- JSON ------------------------------------------------------------------------------------------------

/** For CI and trackers. Artifact paths only: no screenshot bytes, no traces, no credentials. */
export function buildRunJson(input: ReportInput): string {
  const { run } = input;
  return JSON.stringify(
    {
      schemaVersion: 1,
      generatedAt: (input.generatedAt ?? new Date()).toISOString(),
      suite: { id: run.suiteId, name: input.suiteName },
      run: {
        id: run.id,
        startedAt: new Date(run.startedAt).toISOString(),
        durationMs: run.durationMs,
        baseUrl: run.baseUrl,
        outcome: run.outcome,
        summary: run.summary,
        ...(run.errorMessage ? { errorMessage: run.errorMessage } : {}),
      },
      coverage: totalCoverage(run.results),
      results: run.results.map((r) => ({
        testCaseId: r.testCaseId,
        title: r.title,
        status: r.status,
        attempts: r.attempts,
        durationMs: r.durationMs,
        ...(r.failedStep ? { failedStep: r.failedStep } : {}),
        ...(r.error ? { error: r.error } : {}),
        ...(r.coverage ? { coverage: r.coverage } : {}),
        ...(r.steps?.length ? { steps: r.steps } : {}),
        artifacts: r.artifacts.map((a) => ({ kind: a.kind, path: a.path, attempt: a.attempt })),
      })),
    },
    null,
    2
  );
}

// ---- JUnit -----------------------------------------------------------------------------------------------

const xml = (value: string) =>
  value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** JUnit XML. A flaky test passes (its retry passed) and says so in system-out. Paths only. */
export function buildJUnit(input: ReportInput): string {
  const { run } = input;
  const failures = run.results.filter((r) => r.status === 'failed').length;
  const skipped = run.results.filter((r) => r.status === 'skipped').length;
  const cases = run.results.map((r) => {
    const time = (r.durationMs / 1000).toFixed(3);
    const files = r.artifacts.map((a) => `${a.kind}: ${a.path}`);
    const out = [...(r.status === 'flaky' ? [`flaky: passed on attempt ${r.attempts}`] : []), ...stepLines(r.steps).map((line) => `step ${line}`), ...files].join('\n');
    const body =
      r.status === 'failed'
        ? `<failure message="${xml((r.failedStep ?? r.error ?? 'Test failed').slice(0, 300))}" type="AssertionError">${xml(r.error ?? '')}</failure>`
        : r.status === 'skipped'
          ? `<skipped${r.error ? ` message="${xml(r.error.slice(0, 300))}"` : ''}/>`
          : '';
    return `    <testcase classname="${xml(input.suiteName)}" name="${xml(r.title)}" time="${time}">${body}${out ? `<system-out>${xml(out)}</system-out>` : ''}</testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="${xml(input.suiteName)}" tests="${run.results.length}" failures="${failures}" skipped="${skipped}" time="${(run.durationMs / 1000).toFixed(3)}">
  <testsuite name="${xml(input.suiteName)}" tests="${run.results.length}" failures="${failures}" errors="0" skipped="${skipped}" time="${(run.durationMs / 1000).toFixed(3)}" timestamp="${new Date(run.startedAt).toISOString()}">
${cases.join('\n')}
  </testsuite>
</testsuites>
`;
}

// ---- HTML ------------------------------------------------------------------------------------------------

const CHIP: Record<RegressionResult['status'], string> = { passed: 'c-pass', failed: 'c-fail', flaky: 'c-medium', skipped: 'c-skipped' };

function list(title: string, items: string[] | undefined): string {
  if (!items?.length) return '';
  return `<dt>${escapeHtml(title)}</dt><dd><ul>${items.map((i) => `<li><code>${escapeHtml(i)}</code></li>`).join('')}</ul></dd>`;
}

/** Every step of a test in order: what was done, the data used, what was expected and what the result was. */
function stepsBlock(r: RegressionResult, open = false): string {
  if (!r.steps?.length) return '';
  const rows = r.steps
    .map((s, i) => {
      const tone = s.status === 'failed' ? 'c-fail' : s.status === 'passed' ? 'c-pass' : 'c-skipped';
      const what = escapeHtml(s.action ?? s.title);
      const checks = s.verify ? `<div class="note">Checks: ${escapeHtml(s.verify)}</div>` : '';
      const expected = s.expected ?? (s.type === 'check' ? s.verify : undefined);
      return `<tr data-step="${i + 1}" class="${s.status === 'failed' ? 'step-failed' : s.status === 'not-run' || s.status === 'not-taken' ? 'step-not-run' : 'step-passed'}"><td>${i + 1}</td><td>${what}${checks}</td><td>${s.data ? `<code>${escapeHtml(s.data)}</code>` : '—'}</td><td>${expected ? escapeHtml(expected) : '—'}</td><td><span class="chip ${tone}">${escapeHtml(stepResultText(s))}</span>${s.durationMs !== undefined ? ` <span class="note">${fmtMs(s.durationMs)}</span>` : ''}</td></tr>`;
    })
    .join('');
  const notRun = r.steps.filter((s) => s.status === 'not-run').length;
  return `<details${open ? ' open' : ''} data-testid="steps-${escapeHtml(r.testCaseId)}"><summary>Steps (${r.steps.length})</summary><table style="margin-top:8px"><thead><tr><th>#</th><th>Step</th><th>Data used</th><th>Expected</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>${notRun > 0 ? `<p class="note">${notRun} ${notRun === 1 ? 'step' : 'steps'} did not run because an earlier step failed.</p>` : ''}</details>`;
}

function failureCard(r: RegressionResult, input: ReportInput, embedded: Set<string>): string {
  const shot = primaryScreenshot(r);
  const trace = r.artifacts.find((a) => a.kind === 'trace');
  const ctx = input.contexts?.[r.testCaseId];
  const dataUri = shot && embedded.has(shot.path) ? input.screenshots?.[shot.path] : undefined;
  const image = dataUri
    ? `<img alt="Screenshot of the failure in ${escapeHtml(r.title)}" src="${escapeHtml(dataUri)}" style="max-width:100%;border:1px solid var(--line);border-radius:8px">`
    : shot
      ? `<p class="note">Screenshot not embedded (the report shows at most ${input.maxEmbedded ?? MAX_EMBEDDED_SCREENSHOTS}). File: <code>${escapeHtml(shot.path)}</code></p>`
      : `<p class="note">No screenshot was captured.</p>`;
  return `<div class="issue s-${r.status === 'failed' ? 'high' : 'medium'}" data-testid="failure-${escapeHtml(r.testCaseId)}">
<h3><span class="chip ${CHIP[r.status]}">${r.status}</span> ${escapeHtml(r.title)}</h3>
<dl>
${r.failedStep ? `<dt>Failed step</dt><dd>${escapeHtml(r.failedStep)}</dd>` : ''}
${r.error ? `<dt>Error</dt><dd><pre class="script" style="white-space:pre-wrap">${escapeHtml(r.error)}</pre></dd>` : ''}
<dt>Attempts</dt><dd>${r.attempts}${r.status === 'flaky' ? ' (passed on a retry; the first attempt failed as shown)' : ''} · ${fmtMs(r.durationMs)}</dd>
${ctx?.url ? `<dt>Page</dt><dd><code>${escapeHtml(ctx.url)}</code></dd>` : ''}
${list('Console errors', ctx?.consoleErrors)}
${list('Failed requests', ctx?.failedRequests)}
${trace ? `<dt>Trace</dt><dd><code>${escapeHtml(trace.path)}</code> <span class="note">Open with <code>npx playwright show-trace</code>. It stays on this computer: it holds network bodies and storage.</span></dd>` : ''}
</dl>
<div style="margin-top:10px">${image}</div>
${stepsBlock(r, true)}
${ctx?.aria ? `<details><summary>Page structure at the failure (ARIA snapshot)</summary><pre class="script">${escapeHtml(ctx.aria)}</pre></details>` : ''}
</div>`;
}

/** One self-contained HTML file: totals, coverage, what changed, and every failure with its screenshot and evidence. */
export function buildRunHtml(input: ReportInput): string {
  const { run } = input;
  const s = run.summary;
  const cov = totalCoverage(run.results);
  const covPct = pct(cov.asserted, cov.steps);
  const diff = diffRuns(input.previous, run);
  const bad = run.results.filter((r) => r.status === 'failed' || r.status === 'flaky');
  const max = input.maxEmbedded ?? MAX_EMBEDDED_SCREENSHOTS;
  const embedded = new Set<string>();
  for (const r of bad) {
    const shot = primaryScreenshot(r);
    if (shot && input.screenshots?.[shot.path] && embedded.size < max) embedded.add(shot.path);
  }
  const verdict = run.outcome === 'error' ? 'v-high' : s.failed > 0 ? 'v-high' : s.flaky > 0 ? 'v-med' : s.total > 0 && s.passed === s.total ? 'v-ok' : 'v-low';
  const verdictText =
    run.outcome === 'error' ? 'The run could not finish' : run.outcome === 'stopped' ? 'The run was stopped' : s.failed > 0 ? `${s.failed} of ${s.total} tests failed` : s.flaky > 0 ? `All tests passed, ${s.flaky} only on a retry` : `All ${s.total} tests passed`;
  const bar = (n: number, color: string) => (n > 0 ? `<i style="width:${(n / Math.max(1, s.total)) * 100}%;background:${color}"></i>` : '');
  const names = (rs: RegressionResult[]) => rs.map((r) => `<li>${escapeHtml(r.title)}</li>`).join('');
  const changes = input.previous
    ? `<section><h2>What changed since the previous run</h2><div class="card two">
<div><h3>Newly failing (${diff.newlyFailing.length})</h3>${diff.newlyFailing.length ? `<ul>${names(diff.newlyFailing)}</ul>` : '<p class="empty">None</p>'}
<h3>Still failing (${diff.stillFailing.length})</h3>${diff.stillFailing.length ? `<ul>${names(diff.stillFailing)}</ul>` : '<p class="empty">None</p>'}</div>
<div><h3>Fixed (${diff.fixed.length})</h3>${diff.fixed.length ? `<ul>${names(diff.fixed)}</ul>` : '<p class="empty">None</p>'}
<h3>Newly flaky (${diff.newlyFlaky.length})</h3>${diff.newlyFlaky.length ? `<ul>${names(diff.newlyFlaky)}</ul>` : '<p class="empty">None</p>'}</div>
</div></section>`
    : '';
  const rows = run.results
    .map((r) => `<tr><td>${escapeHtml(r.title)}</td><td><span class="chip ${CHIP[r.status]}">${r.status}</span></td><td>${r.attempts}</td><td>${fmtMs(r.durationMs)}</td><td>${r.coverage ? `${r.coverage.asserted}/${r.coverage.steps}` : '—'}</td></tr>${r.steps?.length ? `<tr><td colspan="5">${stepsBlock(r)}</td></tr>` : ''}`)
    .join('');
  const body = `
<section><div class="card verdict ${verdict}"><div class="dot">${verdict === 'v-ok' ? '✓' : '!'}</div><div><h2>${escapeHtml(verdictText)}</h2><p>${escapeHtml(input.suiteName)} · ${escapeHtml(run.baseUrl || 'each test used the address it was recorded on')}</p>${run.errorMessage ? `<p>${escapeHtml(run.errorMessage)}</p>` : ''}</div></div>
<div class="kpis">
<div class="kpi"><div class="n">${s.total}</div><div class="l">Tests</div></div>
<div class="kpi"><div class="n">${s.passed}</div><div class="l">Passed</div></div>
<div class="kpi"><div class="n">${s.failed}</div><div class="l">Failed</div></div>
<div class="kpi"><div class="n">${s.flaky}</div><div class="l">Flaky</div></div>
<div class="kpi"><div class="n">${fmtMs(run.durationMs)}</div><div class="l">Duration</div></div>
<div class="kpi" data-testid="coverage-kpi"><div class="n">${covPct}%</div><div class="l">Steps with a check</div><div class="s">${cov.asserted} of ${cov.steps} steps</div></div>
</div>
<div class="bar" role="img" aria-label="Results">${bar(s.passed, '#1b7f3b')}${bar(s.flaky, '#f6b04a')}${bar(s.failed, '#c62828')}${bar(s.skipped, '#b7bccd')}</div>
${lowCoverage(cov) ? '<p class="note">Few steps have a real check. A green run here mostly proves the steps could be clicked, not that the results are right.</p>' : ''}</section>
${changes}
<section><h2>${bad.length ? `Failures and flaky tests <small>${bad.length}</small>` : 'Failures'}</h2>${bad.length ? bad.map((r) => failureCard(r, input, embedded)).join('') : '<p class="empty">No failures in this run.</p>'}</section>
<section><h2>All tests</h2><table><thead><tr><th>Test</th><th>Result</th><th>Attempts</th><th>Time</th><th>Checks</th></tr></thead><tbody>${rows}</tbody></table></section>
<section><p class="note">Screenshots hide password and sensitive fields. Traces are kept on this computer and are not part of this file: they can hold network bodies and storage, so share them only with people who may see that data. Saved logins are never included.</p></section>`;
  return htmlDocument({
    title: `Bhramastra Regression Report: ${input.suiteName}`,
    header: brandHeader({
      title: 'Regression report',
      subtitle: input.suiteName,
      meta: [`Run ${run.id.slice(0, 8)}`, new Date(run.startedAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC', fmtMs(run.durationMs)],
    }),
    body: body + brandFooter(`Run ${run.id}`),
  });
}
