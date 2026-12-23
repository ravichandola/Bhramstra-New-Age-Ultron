import { neutralStroke } from '../gestures/edit';
import { typedPreview } from '../shared/typedValue';
import type { SharedElement } from '../elements/types';
import type { LocatorStep } from '../locators/types';
import { redactSensitiveText, redactTypedValue } from '../regression/redact';
import { describePdfCheck } from '../pdf/describe';
import { redactPdfSpec } from '../pdf/redact';
import type { PdfSpec } from '../pdf/types';
import { describeTableCheck } from '../tables/describe';
import { redactTableSpec, redactTableText } from '../tables/redact';
import type { TableSpec } from '../tables/types';
import { scrubValues, type ValueRef } from '../testdata/plan';
import { keptAsTyped, removedMatch, shareTestData } from '../testdata/share';
import type { TestCase, TestCaseRecording, TestCaseStep, TestDataRow } from '../testcase/types';

/**
 * What leaves the computer when a test case is shared. Every typed value that redaction would change becomes a test
 * data variable (`TEST_DATA.email`) with no default value; free text from the page passes the report redaction. Cookies, API keys and companion login state are never part of a test case.
 */

/** The test case as the server's submit_test_case expects it. */
export interface WireTestCase {
  id: string;
  title: string;
  objective: string;
  preconditions: string;
  steps: TestCaseStep[];
  author_checked: boolean;
  generated_at: number;
  /** Data rows, with the same redaction as the step text: a row can hold personal data. */
  data_sets: TestDataRow[];
  /** The revision a shared draft was edited from; the server refuses to submit over a newer one. */
  expected_revision?: number;
}

const text = (value: string, refs: readonly ValueRef[]) => redactSensitiveText(scrubValues(value, refs, true));
/** A step label, where the variable stands without the quotes the value had. */
const label = (value: string, refs: readonly ValueRef[]) => redactSensitiveText(scrubValues(value, refs));

/**
 * A table check as it leaves the computer. The spec is redacted as text and as personal-looking values; the
 * one-line summaries stored beside it (expected value, assert value) are the spec's own description, so they are
 * rebuilt from the redacted spec instead of being redacted as free text, which would miss a bare phone number.
 */
function uploadTable(spec: TableSpec, refs: readonly ValueRef[]): { table: TableSpec; summary: (original: string) => string } {
  const table = redactTableSpec(spec, (t) => redactTableText(text(t, refs)));
  const original = describeTableCheck(spec);
  const redacted = describeTableCheck(table);
  return { table, summary: (value) => (value === original ? redacted : redactTableText(text(value, refs))) };
}

/** A PDF check as it leaves the computer: the same rebuilt summary as a table check, from the redacted spec. */
function uploadPdf(spec: PdfSpec, refs: readonly ValueRef[]): { pdf: PdfSpec; summary: (original: string) => string } {
  const pdf = redactPdfSpec(spec, (t) => redactTableText(text(t, refs)));
  const original = describePdfCheck(spec);
  const redacted = describePdfCheck(pdf);
  return { pdf, summary: (value) => (value === original ? redacted : redactTableText(text(value, refs))) };
}

/** Identifiers, enumerations and the app's own address: not text from the page, so never scrubbed. */
const NOT_PAGE_TEXT = new Set([
  'id', 'sessionId', 'actionId', 'stepId', 'selectedId', 'dataRef', 'testData', 'kind', 'type', 'role', 'elementType', 'status',
  'collector', 'assertion', 'validation', 'baseUrl', 'origin', 'flag', 'decides',
]);
const isIdKey = (key: string) => /Ids?$/.test(key);

/**
 * Takes the removed values out of every other string: page text seen after a step, dialog messages, selectors,
 * locator names, routes. Alternative locators that hold one are dropped, so replay uses a clean one.
 */
function scrubDeep<T>(node: T, refs: readonly ValueRef[]): T {
  if (refs.length === 0) return node;
  if (typeof node === 'string') return scrubValues(node, refs, true) as T;
  if (Array.isArray(node)) return node.map((item) => scrubDeep(item, refs)) as T;
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) out[key] = NOT_PAGE_TEXT.has(key) || isIdKey(key) ? value : scrubDeep(value, refs);
  const { candidates, selectedId } = node as { candidates?: Array<{ id: string }>; selectedId?: string };
  if (Array.isArray(candidates)) {
    const clean = candidates.filter((c) => JSON.stringify(scrubDeep(c, refs)) === JSON.stringify(c));
    if (clean.length) {
      out.candidates = clean;
      out.selectedId = clean.some((c) => c.id === selectedId) ? selectedId : clean[0]!.id;
    }
  }
  return out as T;
}

interface RecordedValues {
  refs: ValueRef[];
  /** Actions whose value became a variable. */
  variables: ReadonlySet<string>;
  actions: ReadonlyMap<string, { label: string; elementType?: string; inputValue?: string }>;
}

/**
 * A data row as it leaves the computer. A cell is judged like the recorded value of its field: one that would be
 * removed there is left out and listed in `redacted`, so a run asks for it instead of typing a placeholder.
 */
function redactDataRow(row: TestDataRow, recorded: RecordedValues): TestDataRow {
  const values: Record<string, string> = {};
  const redacted = new Set(row.redacted);
  const removed: ValueRef[] = [];
  for (const [actionId, value] of Object.entries(row.values)) {
    const action = recorded.actions.get(actionId);
    const hidden = recorded.variables.has(actionId);
    if (!value || (!hidden && text(value, recorded.refs) === value && keptAsTyped(action ?? { label: '' }, value))) {
      values[actionId] = value;
      continue;
    }
    removed.push({ value, ref: '[personal data]', match: removedMatch(value, false) });
    // The recorded value itself: without a cell the run reads the same variable.
    if (!(hidden && value === action?.inputValue)) redacted.add(actionId);
  }
  // The row's name and expected text often repeat what a cell holds.
  const refs = [...recorded.refs, ...removed];
  return {
    ...row,
    name: text(row.name, refs),
    values,
    ...(redacted.size ? { redacted: [...redacted] } : {}),
    ...(row.outcome ? { outcome: { ...row.outcome, value: text(row.outcome.value, refs) } } : {}),
  };
}

function recordedValues(recording: TestCaseRecording | undefined): RecordedValues {
  if (!recording) return { refs: [], variables: new Set(), actions: new Map() };
  const shared = shareTestData(recording.actions, recording.session.testData);
  return {
    refs: shared.refs,
    variables: new Set(shared.actions.filter((a) => a.dataRef).map((a) => a.id)),
    actions: new Map(recording.actions.map((a) => [a.id, a])),
  };
}

export function redactTestCaseForUpload(tc: TestCase, recording?: TestCaseRecording): WireTestCase {
  const recorded = recordedValues(recording ?? tc.recording);
  const { refs } = recorded;
  return {
    id: tc.id,
    title: text(tc.title, refs),
    objective: text(tc.objective, refs),
    preconditions: text(tc.preconditions, refs),
    steps: tc.steps.map((s) => {
      const t = s.table ? uploadTable(s.table, refs) : undefined;
      const p = s.pdf ? uploadPdf(s.pdf, refs) : undefined;
      const field = (v: string) => (t ? t.summary(v) : p ? p.summary(v) : text(v, refs));
      return {
        ...scrubDeep(s, refs),
        action: label(s.action, refs),
        expected: field(s.expected),
        assertValue: field(s.assertValue),
        observed: field(s.observed),
        ...(t ? { table: t.table } : {}),
        ...(p ? { pdf: p.pdf } : {}),
      };
    }),
    author_checked: Boolean(tc.authorChecked),
    generated_at: tc.generatedAt,
    data_sets: (tc.dataSets ?? []).map((row) => redactDataRow(row, recorded)),
  };
}

export function redactRecordingForUpload(recording: TestCaseRecording): TestCaseRecording {
  const shared = shareTestData(recording.actions, recording.session.testData);
  const { refs } = shared;
  const actions = shared.actions.map((a) => {
    // A typed value that had to be hidden or cut is a variable by now, so the rest of typed text travels as typed.
    // Anything else (a file name, a checkbox) passes the report redaction and the preview cut.
    const isTyped = a.dataRef || (a.kind === 'input' && a.elementType !== 'file' && a.elementType !== 'checkbox');
    const typed = !isTyped && a.inputValue ? typedPreview(redactTypedValue({ label: a.label, elementType: a.elementType }, a.inputValue)) : a.inputValue;
    return {
      ...a,
      label: label(a.label, refs),
      result: label(a.result, refs),
      ...(a.aiLabel ? { aiLabel: label(a.aiLabel, refs) } : {}),
      ...(typed !== undefined ? { inputValue: typed } : {}),
      ...(a.gesture?.type === 'path' && a.gesture.personal ? { gesture: neutralStroke(a.gesture), position: { x: 0.8, y: 0.5 } } : {}),
    };
  });
  // Variables travel without their values: whoever runs the test supplies them.
  const { testData: _old, ...session } = recording.session;
  return scrubDeep({
    session: {
      ...session,
      ...(shared.testData.length ? { testData: shared.testData } : {}),
      entryRoute: redactSensitiveText(session.entryRoute),
      ...(session.pages ? { pages: session.pages.map((p) => redactSensitiveText(p)) } : {}),
    },
    actions,
    checkpoints: recording.checkpoints.map((c) => {
      const t = c.table ? uploadTable(c.table, refs) : undefined;
      const p = c.pdf ? uploadPdf(c.pdf, refs) : undefined;
      const field = (v: string) => (t ? t.summary(v) : p ? p.summary(v) : text(v, refs));
      return { ...c, expectedValue: field(c.expectedValue), actualValue: field(c.actualValue), ...(t ? { table: t.table } : {}), ...(p ? { pdf: p.pdf } : {}) };
    }),
  }, refs);
}

const stepTexts = (step: LocatorStep) => (step.kind === 'role' ? [step.name] : [step.value]);
const keepsData = (text: string) => redactSensitiveText(text) !== text;

/**
 * A shared element as it leaves the computer. Its name came from a recorded label, so it passes the report
 * redaction. Alternative locator candidates that hold personal data (an email in an accessible name) are left out;
 * the selected one stays, since the test cases that use it already carry it in their recording.
 */
export function redactElementForUpload(element: SharedElement): SharedElement {
  const candidates = element.locator.candidates.filter((c) => c.id === element.locator.selectedId || !c.steps.flatMap(stepTexts).some(keepsData));
  return { ...element, name: redactSensitiveText(element.name), locator: { ...element.locator, candidates } };
}
