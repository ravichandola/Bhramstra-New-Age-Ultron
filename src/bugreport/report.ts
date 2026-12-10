import { clip } from '../ai/text';
import { renderLocator } from '../locators/playwright';
import { stepTitle } from '../services/exportService';
import { sanitizeDiagnosticText } from '../shared/sanitize';
import { scrubValues, type ValueRef } from '../testdata/plan';
import type { ActionItem, RecordingSession } from '../types/session';
import { describeExpectation, type BugFailure } from './failures';

/** Wording of a report. Written by rules; the on-device model may rewrite it (never the steps). */
export interface BugDraft {
  title: string;
  expected: string;
  actual: string;
}

export interface BugContext {
  failure: BugFailure;
  session: Pick<RecordingSession, 'targetLabel' | 'origin' | 'baseUrl' | 'entryRoute' | 'gaps'>;
  /** Actions with typed values already replaced by TEST_DATA references (applyTestData). */
  actions: readonly ActionItem[];
  /** Known typed values, scrubbed from free text such as error messages. */
  refs: readonly ValueRef[];
  browser?: string;
  date?: string;
  /** The team's copy of this recording's test case, when it was shared; the link opens it in the Admin Console. */
  sharedCase?: { title: string; url: string | null };
}

/** Facts the model may see: already scrubbed, short, and without raw values. */
export interface BugFacts {
  source: 'checkpoint' | 'replay';
  page?: string;
  expectation: string;
  actual: string;
  recentSteps: string[];
}

export interface BugReport extends BugDraft {
  environment: Array<[string, string]>;
  steps: string[];
  details: string[];
  /** Raw (scrubbed) error output, shown in a code block. */
  error?: string;
}

const ANSI = /\u001b\[[0-9;]*m/g;
const RECENT_STEPS = 8;

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const clean = (text: string, refs: readonly ValueRef[]) => sanitizeDiagnosticText(scrubValues(text.replace(ANSI, ''), refs)).trim();
const firstLine = (text: string) => text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';

function stepLine(action: ActionItem): string {
  return `${action.pageName ? `[${action.pageName}] ` : ''}${stepTitle(action)}`;
}

interface Analysis {
  expectation: string;
  actual: string;
  page?: string;
  steps: ActionItem[];
  locator?: string;
  error?: string;
  /** Replay only: the failing step, when it could be matched to a recorded action. */
  failingStep?: ActionItem;
}

function analyze({ failure, actions, refs }: BugContext): Analysis {
  const ordered = [...actions].sort((a, b) => a.step - b.step);
  const { source } = failure;
  if (source.kind === 'checkpoint') {
    const cp = source.checkpoint;
    return {
      expectation: describeExpectation(cp),
      actual: clip(clean(cp.actualValue, refs), 200) || 'The check did not pass.',
      page: cp.pageName,
      steps: ordered.filter((a) => a.timestamp <= cp.createdAt),
      locator: cp.locator ? clean(renderLocator(cp.locator).expression, refs) : undefined,
    };
  }
  const failingStep = source.stepNumber === undefined ? undefined : ordered.find((a) => a.step === source.stepNumber);
  const error = clean(source.error, refs);
  return {
    expectation: source.stepTitle ? `the step "${clean(source.stepTitle, refs)}" completes` : 'the recorded journey completes',
    actual: clip(firstLine(error), 300) || 'The replay failed without an error message.',
    page: failingStep?.pageName,
    steps: source.stepNumber === undefined ? ordered : ordered.filter((a) => a.step <= source.stepNumber!),
    locator: failingStep?.locator ? clean(renderLocator(failingStep.locator).expression, refs) : undefined,
    error: error ? clip(error, 600) : undefined,
    failingStep,
  };
}

export function buildBugFacts(ctx: BugContext): BugFacts {
  const a = analyze(ctx);
  return {
    source: ctx.failure.source.kind,
    page: a.page,
    expectation: a.expectation,
    actual: a.actual,
    recentSteps: a.steps.slice(-RECENT_STEPS).map((s) => clean(stepLine(s), ctx.refs)),
  };
}

/** Deterministic wording, used until (or without) an AI rewrite. */
export function draftFromFacts(facts: Pick<BugFacts, 'page' | 'expectation' | 'actual'>): BugDraft {
  const prefix = facts.page ? `${facts.page}: ` : '';
  return {
    title: clip(`${prefix}${facts.expectation} (found: ${facts.actual})`, 100),
    expected: `${capitalize(facts.expectation)}.`,
    actual: `${capitalize(facts.actual)}${/[.!?]$/.test(facts.actual) ? '' : '.'}`,
  };
}

export function buildBugReport(ctx: BugContext, draft?: BugDraft): BugReport {
  const a = analyze(ctx);
  const { session, refs } = ctx;
  const base = session.baseUrl ?? (session.origin.startsWith('http') ? session.origin : `https://${session.origin}`);
  const environment: Array<[string, string]> = [['App', `${session.targetLabel} (${session.origin})`]];
  if (a.page) environment.push(['Page', a.page]);
  if (ctx.browser) environment.push(['Browser', ctx.browser]);
  if (ctx.date) environment.push(['Reported', ctx.date]);
  if (ctx.sharedCase) {
    environment.push(['Test case', ctx.sharedCase.url ? `${ctx.sharedCase.title} (${ctx.sharedCase.url})` : `${ctx.sharedCase.title} (shared with your team workspace)`]);
  }

  const details: string[] = [];
  if (a.locator) details.push(`Failing locator: \`${a.locator}\``);
  for (const gap of (session.gaps ?? []).filter((g) => g.externalOrigin)) details.push(`Note: ${clean(gap.reason.replace(/\s+/g, ' '), refs)}`);

  return {
    ...(draft ?? draftFromFacts({ page: a.page, expectation: a.expectation, actual: a.actual })),
    environment,
    steps: [`Open ${base}${session.entryRoute}`, ...a.steps.map((s) => clean(stepLine(s), refs))],
    details,
    error: a.error,
  };
}

export function bugReportMarkdown(report: BugReport): string {
  const lines = [`# ${report.title}`, '', '## Environment', ...report.environment.map(([k, v]) => `- **${k}:** ${v}`), ''];
  lines.push('## Steps to reproduce', ...report.steps.map((s, i) => `${i + 1}. ${s}`), '');
  lines.push('## Expected result', report.expected, '', '## Actual result', report.actual);
  if (report.details.length > 0) lines.push('', '## Details', ...report.details.map((d) => `- ${d}`));
  if (report.error) lines.push('', '### Error output', '```', report.error, '```');
  return lines.join('\n');
}
