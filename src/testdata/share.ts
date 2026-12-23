/**
 * Test data for a recording that is shared. Redaction changes personal values before they leave the computer, and
 * a changed value typed on another computer is wrong ("[personal data]" in an address field). So every value the
 * upload would change becomes a variable with no value: whoever runs the test supplies it, from the environment
 * or a data row. Pure: no storage, no network.
 */
import { redactTypedValue, SENSITIVE_LABEL } from '../regression/redact';
import { hashText } from '../ai/text';
import { sanitizeDiagnosticText } from '../shared/typedValue';
import type { ActionItem, TestVariable } from '../types/session';
import { fieldNameOf } from './classify';
import { applyTestData, detectTestData, variableName, variableValueRefs, type DetectedVariable, type ValueRef } from './plan';

/** Longer values leave the computer only as a preview (see typedPreview), so they cannot be replayed either. */
const MAX_SHARED_LENGTH = 40;
/** Shorter personal values are not searched for in free text: "IN" or "12" would rewrite unrelated words. */
const MIN_SCRUB_LENGTH = 3;

const URL_WITH_HIDDEN_PART = /https?:\/\/[^\s?#]*[?#]/i;

/** Whether the value can travel as typed. */
function keptAsTyped(action: Pick<ActionItem, 'label' | 'elementType'>, value: string): boolean {
  const line = value.replace(/\s+/g, ' ').trim();
  return (
    redactTypedValue({ label: action.label, elementType: action.elementType }, value) === value &&
    !(URL_WITH_HIDDEN_PART.test(value) && sanitizeDiagnosticText(value) !== value) &&
    line.length <= MAX_SHARED_LENGTH
  );
}

export interface SharedTestData {
  /** Actions with each removed value replaced by its `TEST_DATA.<name>` reference. */
  actions: ActionItem[];
  /** The session's variables, old and new, all without a value. */
  testData: TestVariable[];
  /** Typed value and reference pairs, longest value first, for scrubbing free text. */
  refs: ValueRef[];
}

export function shareTestData(actions: readonly ActionItem[], known: readonly TestVariable[] = []): SharedTestData {
  // An action that already reads a variable (a recording that was shared before) is left as it is.
  const raw = actions.filter((a) => !a.dataRef);
  const names = new Set(known.map((v) => v.name));
  const classified = detectTestData(raw, {}, names);
  for (const v of classified) names.add(v.name);
  const covered = new Set(classified.flatMap((v) => v.actionIds));

  const personal = new Map<string, DetectedVariable>();
  for (const action of raw) {
    const value = action.inputValue;
    if (action.kind !== 'input' || !value || covered.has(action.id)) continue;
    if (['file', 'checkbox'].includes(action.elementType ?? '') || keptAsTyped(action, value)) continue;
    const key = `personal:${hashText(value)}`;
    const existing = personal.get(key);
    if (existing) {
      existing.actionIds.push(action.id);
      continue;
    }
    const fieldLabel = fieldNameOf(action.label);
    const secret = action.elementType === 'password' || SENSITIVE_LABEL.test(action.label);
    personal.set(key, {
      key,
      ...variableName(fieldLabel, 'personal', names),
      kind: secret ? 'secret' : 'personal',
      secret,
      fieldLabel,
      defaultValue: '',
      actionIds: [action.id],
    });
  }

  const variables = [...classified, ...personal.values()];
  const short = new Set(
    [...personal.values()].filter((v) => (actions.find((a) => a.id === v.actionIds[0])?.inputValue?.trim().length ?? 0) < MIN_SCRUB_LENGTH).map((v) => `TEST_DATA.${v.name}`)
  );
  return {
    actions: applyTestData(actions, variables),
    testData: [...known, ...variables].map(({ name, envName, kind, secret, fieldLabel }) => ({ name, envName, kind, secret, fieldLabel, defaultValue: '' })),
    refs: variableValueRefs(actions, variables)
      .filter((r) => !short.has(r.ref))
      .sort((a, b) => b.value.length - a.value.length),
  };
}
