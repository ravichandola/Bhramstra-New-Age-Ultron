import { redactSensitiveText } from '../../../src/regression/redact';
import { isAbsolute, relative, sep } from 'node:path';
import { healsOf } from '../../../src/regression/heal.ts';
import { parseStepDetails, STEP_DETAILS_ANNOTATION } from '../../../src/regression/stepDetail.ts';
import type { ArtifactRef, ExecutedStep, RegressionResult, ResultStatus, StepCoverage } from '../../../src/regression/types.ts';

export interface RawAttempt {
  retry: number;
  status: string;
  durationMs: number;
  error?: string;
  steps?: { title: string; failed: boolean; durationMs?: number }[];
  attachments?: { name: string; contentType?: string; path: string }[];
  annotations?: { type: string; description?: string }[];
}

/** A failure that happened because the login ran out is reported as that, so nobody hunts for an app bug. */
export const SESSION_EXPIRED_NOTE = 'SESSION_EXPIRED: the app asked for a sign-in in the middle of the run, so the saved login ran out or was ended. Log in again, then re-run. ';
const expiredNote = (attempt: RawAttempt): string => (attempt.annotations?.some((a) => a.type === 'session-expired') ? SESSION_EXPIRED_NOTE : '');

/** A failed attempt that uploaded a stand-in file says so first: the app may have refused the stand-in, not the step. */
export const standInNote = (attempt: RawAttempt): string => {
  const used = attempt.annotations?.filter((a) => a.type === 'upload').map((a) => a.description ?? '') ?? [];
  return used.length > 0 ? `This run uploaded stand-in files, not the recorded ones (${used.join('; ').slice(0, 300)}). The app may have refused them. ` : '';
};

/**
 * Google, and other sites with their own bot detection, answer an automated browser with a captcha page. That is not a
 * bug in the app under test and no wait or selector fixes it, so the failure says so instead of "navigation timed out".
 */
export const BOT_CHECK_NOTE = 'BOT_CHECK: the site showed its own captcha or "unusual traffic" page to the automated browser, so this run could not continue. Test your own app or a test environment; sites like Google block automated searches. ';
const BOT_CHECK_PAGE = /google\.[a-z.]+\/sorry\/|\/recaptcha\/|\bcaptcha-delivery\b|\/cdn-cgi\/challenge-platform\//i;
const botCheckNote = (error: string): string => (BOT_CHECK_PAGE.test(error) ? BOT_CHECK_NOTE : '');

const ANSI = /\u001b\[[0-9;]*m/g;
export const MAX_ERROR_CHARS = 2000;

export const cleanError = (text: string): string => redactSensitiveText(text.replace(ANSI, '').trim().slice(0, MAX_ERROR_CHARS));

function parseCoverage(attempts: readonly RawAttempt[]): StepCoverage | undefined {
  for (const attempt of attempts) {
    for (const a of attempt.annotations ?? []) {
      const m = a.type === 'coverage' ? /^(\d+)\/(\d+)$/.exec(a.description ?? '') : null;
      if (m) return { asserted: Number(m[1]), steps: Number(m[2]) };
    }
  }
  return undefined;
}

/** Most steps kept per test, and the longest title, so one odd recording cannot bloat the run record. */
export const MAX_STEPS_PER_TEST = 300;
const MAX_STEP_TITLE = 300;

/**
 * The steps of one attempt as the report lists them. The spec's own plan (what each step does, its data and what it
 * expects) is joined with what ran by step title; planned steps that never started are listed as not run.
 */
export function executedSteps(attempt: RawAttempt | undefined): ExecutedStep[] {
  const ran = (attempt?.steps ?? []).map((s) => ({
    title: s.title.slice(0, MAX_STEP_TITLE),
    status: s.failed ? ('failed' as const) : ('passed' as const),
    ...(typeof s.durationMs === 'number' && s.durationMs >= 0 ? { durationMs: s.durationMs } : {}),
  }));
  const plan = parseStepDetails(attempt?.annotations?.find((a) => a.type === STEP_DETAILS_ANNOTATION)?.description);
  const out: ExecutedStep[] = [];
  const used = new Set<number>();
  const failed = ran.some((r) => r.status === 'failed');
  for (const d of plan) {
    const at = ran.findIndex((r, i) => !used.has(i) && r.title === d.title);
    const r = at === -1 ? undefined : ran[at];
    if (at !== -1) used.add(at);
    out.push({
      title: d.title,
      status: r ? r.status : d.branch && !failed ? 'not-taken' : 'not-run',
      ...(r?.durationMs !== undefined ? { durationMs: r.durationMs } : {}),
      type: d.type,
      action: d.action,
      ...(d.data ? { data: d.data } : {}),
      ...(d.expected ? { expected: d.expected } : {}),
      ...(d.verify ? { verify: d.verify } : {}),
    });
  }
  // Steps the plan does not know (an older spec, or a step added by Playwright itself) keep their place at the end.
  ran.forEach((r, i) => {
    if (!used.has(i)) out.push(r);
  });
  return out.slice(0, MAX_STEPS_PER_TEST);
}

/** Artifact path relative to the run folder, or null when it points outside it (never expose other files). */
export function relativeArtifactPath(runDir: string, absolute: string): string | null {
  if (!isAbsolute(absolute)) return null;
  const rel = relative(runDir, absolute);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

function artifactsOf(attempts: readonly RawAttempt[], runDir: string): ArtifactRef[] {
  const out: ArtifactRef[] = [];
  for (const attempt of attempts) {
    for (const att of attempt.attachments ?? []) {
      const path = relativeArtifactPath(runDir, att.path);
      if (!path) continue;
      const kind = att.name === 'trace' ? 'trace' : /^screenshot(-page-\d+)?$/.test(att.name) ? 'screenshot' : att.name === 'context' ? 'context' : att.name === 'video' ? 'video' : null;
      if (kind) out.push({ kind, path, attempt: attempt.retry });
    }
  }
  return out;
}

/**
 * One test's attempts folded into one result. Passing only on a retry is `flaky`, never `passed`.
 * The error and failed step come from the first failed attempt, so a retry that passes does not hide
 * what went wrong.
 */
export function aggregateAttempts(
  entry: { testCaseId: string; title: string },
  attemptsIn: readonly RawAttempt[],
  runDir: string
): RegressionResult {
  const attempts = [...attemptsIn].sort((a, b) => a.retry - b.retry);
  const last = attempts[attempts.length - 1];
  const failed = attempts.find((a) => a.status !== 'passed' && a.status !== 'skipped');
  let status: ResultStatus;
  if (!last) status = 'skipped';
  else if (last.status === 'skipped') status = 'skipped';
  else if (last.status === 'passed') status = attempts.length > 1 ? 'flaky' : 'passed';
  else status = 'failed';

  const failedStep = failed?.steps?.find((s) => s.failed)?.title;
  const coverage = parseCoverage(attempts);
  const steps = executedSteps(failed ?? last);
  // A heal counts only when the attempt that used it passed; a failed run says nothing about the fallback.
  const healed = status === 'passed' || status === 'flaky' ? healsOf(last?.annotations).map((h) => ({ ...h, selector: redactSensitiveText(h.selector) })) : [];
  return {
    testCaseId: entry.testCaseId,
    title: entry.title,
    status,
    attempts: attempts.length,
    durationMs: attempts.reduce((sum, a) => sum + (a.durationMs || 0), 0),
    ...(failedStep ? { failedStep } : {}),
    ...(failed?.error ? { error: cleanError(expiredNote(failed) + standInNote(failed) + botCheckNote(failed.error) + failed.error) } : {}),
    artifacts: artifactsOf(attempts, runDir),
    ...(coverage ? { coverage } : {}),
    ...(steps.length > 0 ? { steps } : {}),
    ...(healed.length > 0 ? { healed } : {}),
  };
}

export function skippedResult(entry: { testCaseId: string; title: string }, reason?: string): RegressionResult {
  return {
    testCaseId: entry.testCaseId,
    title: entry.title,
    status: 'skipped',
    attempts: 0,
    durationMs: 0,
    ...(reason ? { error: reason } : {}),
    artifacts: [],
  };
}

export function failedResult(entry: { testCaseId: string; title: string }, error: string): RegressionResult {
  return { ...skippedResult(entry), status: 'failed', error: cleanError(error) };
}
