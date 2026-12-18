import { describePdfCheck } from '../pdf/describe';
import { describeTableCheck } from '../tables/describe';
import { CHECKPOINT_KIND_LABELS, kindNeedsValue } from '../shared/checkpointKinds';
import { isAutomatedCheck } from './checks';
import { effectiveConfidence } from './clickReview';
import { readableRoute, readableRoutesIn } from '../shared/sanitize';
import type { ActionItem, ActionOutcome, CheckpointItem, RecordingSession } from '../types/session';
import type { TestCase, TestCaseStep } from './types';

const PART_RE = / \(part (\d+)\)$/;
/** Which part a title names: 1 for a title without a suffix. */
const partNumber = (title: string): number => Number(PART_RE.exec(title)?.[1] ?? 1);

/** Bump when generated wording or filtering improves, so untouched drafts are rebuilt. */
export const GENERATOR_VERSION = 2;

const ROUTE_RE = /→\s*(\S+)/;

interface Expectation extends Pick<TestCaseStep, 'expected' | 'assertion' | 'observed' | 'validation'> {
  target?: string;
  assertValue?: string;
  fragile?: boolean;
}

const quote = (text: string) => `"${text}"`;

/**
 * Pick the strongest thing the page did after the action: a dialog or message appearing says
 * the most, then a URL change, then a new heading, then something closing.
 */
const isFrameworkNoise = (s: { selector?: string }) => /route-announcer/i.test(s.selector ?? '');

export function expectationFromOutcome(raw: ActionOutcome): Expectation | null {
  // Outcomes saved before the recorder ignored framework live regions may still hold them.
  const outcome: ActionOutcome = {
    ...raw,
    appeared: raw.appeared.filter((s) => !isFrameworkNoise(s)),
    disappeared: raw.disappeared.filter((s) => !isFrameworkNoise(s)),
  };
  const dialog = outcome.appeared.find((s) => s.role === 'dialog');
  const alert = outcome.appeared.find((s) => s.role === 'alert');
  const fragileOf = (s?: { fragile?: boolean }) => (s?.fragile ? { fragile: true } : {});
  const heading = outcome.appeared.find((s) => s.role === 'heading');
  const closed = outcome.disappeared.find((s) => s.role === 'dialog');
  const rows = outcome.countChanged?.[0];
  const seen = [
    outcome.urlChangedTo && `URL became ${outcome.urlChangedTo}`,
    ...(outcome.countChanged ?? []).map((c) => `${quote(c.text)} went from ${c.from} to ${c.to} items`),
    ...outcome.appeared.map((s) => `${s.role} ${quote(s.text)} appeared`),
    ...outcome.disappeared.map((s) => `${s.role} ${quote(s.text)} went away`),
  ].filter(Boolean).join('; ');
  const base = { observed: seen || 'Page title changed', validation: 'observed' as const };

  if (alert) return { ...base, expected: `Message ${quote(alert.text)} is shown`, assertion: 'text_contains', target: alert.selector, assertValue: alert.text, ...fragileOf(alert) };
  if (dialog) return { ...base, expected: `Dialog ${quote(dialog.text)} opens`, assertion: 'visible', target: dialog.selector, ...fragileOf(dialog) };
  if (outcome.urlChangedTo) return { ...base, expected: `URL matches ${readableRoute(outcome.urlChangedTo)}`, assertion: 'url_matches', assertValue: outcome.urlChangedTo };
  if (rows) return { ...base, expected: `${quote(rows.text)} shows ${rows.to} ${rows.to === 1 ? 'item' : 'items'}`, assertion: 'count', target: rows.selector, assertValue: String(rows.to), ...fragileOf(rows) };
  if (heading) return { ...base, expected: `Heading ${quote(heading.text)} is shown`, assertion: 'text_contains', target: heading.selector, assertValue: heading.text, ...fragileOf(heading) };
  if (closed) return { ...base, expected: `Dialog ${quote(closed.text)} closes`, assertion: 'hidden', target: closed.selector, ...fragileOf(closed) };
  if (outcome.titleChangedTo) return { ...base, expected: `Page title becomes ${quote(outcome.titleChangedTo)}`, assertion: null };
  return null;
}

function expectedFromAction(action: ActionItem): Expectation {
  const fallback = { observed: action.result, validation: 'inferred' as const };
  if (action.kind === 'navigation') {
    const route = ROUTE_RE.exec(action.result)?.[1];
    if (action.externalOrigin) {
      return { ...fallback, expected: `Browser leaves the app for ${action.externalOrigin}`, assertion: null };
    }
    return route
      ? { ...fallback, expected: `URL matches ${readableRoute(route)}`, assertion: 'url_matches', assertValue: route, validation: 'observed' }
      : { ...fallback, expected: `Page opens: ${action.label}`, assertion: null };
  }
  // Inside an iframe the URL/title are the frame's, not the page's, so they are not a useful check.
  const outcome = action.outcome && action.frameSelector
    ? { ...action.outcome, urlChangedTo: undefined, titleChangedTo: undefined }
    : action.outcome;
  const fromPage = outcome ? expectationFromOutcome(outcome) : null;
  if (fromPage) return fromPage;
  // Nothing visible changed after the action, so there is nothing solid to assert. Say so
  // instead of inventing a check; the reviewer decides what "success" means here.
  switch (action.kind) {
    case 'input':
      return { ...fallback, expected: 'Field shows the entered value', assertion: null };
    case 'hover':
      return { ...fallback, expected: `${action.label} is visible`, assertion: 'visible' };
    default:
      return { ...fallback, expected: 'No visible change was seen. Describe what should happen.', assertion: null };
  }
}

const HAS_VERB = /^(click|double-click|right-click|press|check|uncheck|select|toggle|type|enter|fill|upload|choose|hover|navigate|open|leave|submit)\b/i;

/** Recorded labels often already start with a verb ("Click on ..."); only add one when it is missing. */
function describeAction(action: ActionItem): string {
  const text = readableRoutesIn(action.aiLabel || action.label);
  if (action.kind === 'navigation' || HAS_VERB.test(text)) return text;
  switch (action.kind) {
    case 'input': return `Enter value in ${text}`;
    case 'hover': return `Hover over ${text}`;
    default: return `Click ${text}`;
  }
}

/**
 * Turn a finished recording into a draft test case: one step per action, each with an
 * expected result. Steps backed by a checkpoint reuse its assertion and keep the
 * Passed/Failed result from when it was evaluated live; the others are marked "inferred"
 * so the reviewer knows to look at them.
 */
export function generateTestCase(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[],
  now = Date.now()
): TestCase {
  const byTimestamp = new Map(checkpoints.map((cp) => [cp.createdAt, cp]));
  const ordered = [...actions].sort((a, b) => a.step - b.step);
  const steps: TestCaseStep[] = [];

  for (const action of ordered) {
    if (action.kind === 'checkpoint') {
      const cp = byTimestamp.get(action.timestamp);
      if (!cp) continue;
      steps.push({
        id: `tcs-${action.id}`,
        actionId: action.id,
        step: steps.length + 1,
        action: `Verify ${cp.pageName ? `on ${cp.pageName}: ` : ''}${CHECKPOINT_KIND_LABELS[cp.kind].toLowerCase()}`,
        expected: cp.expectedValue,
        assertion: cp.kind,
        assertValue: cp.kind === 'table' && cp.table ? describeTableCheck(cp.table) : cp.kind === 'pdf' && cp.pdf ? describePdfCheck(cp.pdf) : kindNeedsValue(cp.kind) ? cp.expectedValue : '',
        ...(cp.kind === 'table' && cp.table ? { table: cp.table } : {}),
        ...(cp.kind === 'pdf' && cp.pdf ? { pdf: cp.pdf } : {}),
        target: cp.selector,
        ...(cp.frameSelector ? { frameSelector: cp.frameSelector } : {}),
        observed: cp.actualValue,
        validation: cp.status === 'pass' ? 'passed' : 'failed',
        included: true,
        edited: false,
      });
      continue;
    }
    const exp = expectedFromAction(action);
    steps.push({
      id: `tcs-${action.id}`,
      actionId: action.id,
      step: steps.length + 1,
      action: describeAction(action),
      expected: exp.expected,
      assertion: exp.assertion,
      assertValue: exp.assertValue ?? '',
      target: exp.target ?? action.selector,
      ...(exp.fragile ? { fragile: true } : {}),
      ...(action.frameSelector ? { frameSelector: action.frameSelector } : {}),
      observed: exp.observed,
      validation: exp.validation,
      included: true,
      edited: false,
      // Until someone keeps it, a click the recorder was unsure about must not fail a replay.
      ...(effectiveConfidence(action) === 'unsure' ? { unsureClick: true as const, optional: true } : {}),
    });
  }

  const label = session.currentPageName || session.targetLabel;
  const prev = session.continuesFrom;
  const part = prev ? partNumber(prev.title) + 1 : 0;
  return {
    id: session.id,
    sessionId: session.id,
    title: prev ? `${prev.title.replace(PART_RE, '')} (part ${part})` : `${label}: ${readableRoute(session.entryRoute, 40)} journey`,
    objective: `Confirm the recorded ${label} journey behaves as observed.`,
    preconditions: prev
      ? `Continues after ${prev.title}; starts in a fresh browser, signed in only.`
      : `App is reachable at ${session.baseUrl ?? session.origin}; start from ${readableRoute(session.entryRoute)}.`,
    steps,
    status: 'draft',
    generatedAt: now,
    generatorVersion: GENERATOR_VERSION,
  };
}

/** Steps a reviewer has not confirmed yet: anything recorded, guessed or failed that was not edited. */
export function stepsNeedingAttention(testCase: TestCase): TestCaseStep[] {
  return testCase.steps.filter(
    (s) => s.included && !s.edited && s.validation !== 'passed'
  );
}

/** Why a draft cannot be submitted yet, or null when it can. */
export function submitBlocker(testCase: TestCase): string | null {
  const included = testCase.steps.filter((s) => s.included);
  if (included.length === 0) return 'Keep at least one step.';
  if (included.some((s) => !s.expected.trim())) return 'Every kept step needs an expected result.';
  if (!testCase.title.trim()) return 'Give the test case a title.';
  const noValue = included.find((s) => s.assertion && s.assertion !== 'table' && s.assertion !== 'pdf' && kindNeedsValue(s.assertion) && !s.assertValue.trim());
  if (noValue) return `Step ${noValue.step}: the automated check needs a value, or set the check to None.`;
  const badPdf = included.find((s) => s.assertion === 'pdf' && !isAutomatedCheck(s));
  if (badPdf) return `Step ${badPdf.step}: the PDF check is incomplete, or set the check to None.`;
  const badTable = included.find((s) => s.assertion === 'table' && !isAutomatedCheck(s));
  if (badTable) return `Step ${badTable.step}: the table check is incomplete, or set the check to None.`;
  if (!testCase.authorChecked) return 'Confirm you checked the expected results against the spec.';
  return null;
}
