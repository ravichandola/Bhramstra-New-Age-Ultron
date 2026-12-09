import { isAbsolute, relative, sep } from 'node:path';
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

const ANSI = /\u001b\[[0-9;]*m/g;
export const MAX_ERROR_CHARS = 2000;

export const cleanError = (text: string): string => text.replace(ANSI, '').trim().slice(0, MAX_ERROR_CHARS);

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

/** The steps of one attempt as the report lists them. */
export function executedSteps(attempt: RawAttempt | undefined): ExecutedStep[] {
  return (attempt?.steps ?? []).slice(0, MAX_STEPS_PER_TEST).map((s) => ({
    title: s.title.slice(0, MAX_STEP_TITLE),
    status: s.failed ? 'failed' : 'passed',
    ...(typeof s.durationMs === 'number' && s.durationMs >= 0 ? { durationMs: s.durationMs } : {}),
  }));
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
  return {
    testCaseId: entry.testCaseId,
    title: entry.title,
    status,
    attempts: attempts.length,
    durationMs: attempts.reduce((sum, a) => sum + (a.durationMs || 0), 0),
    ...(failedStep ? { failedStep } : {}),
    ...(failed?.error ? { error: cleanError(failed.error) } : {}),
    artifacts: artifactsOf(attempts, runDir),
    ...(coverage ? { coverage } : {}),
    ...(steps.length > 0 ? { steps } : {}),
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
