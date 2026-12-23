/**
 * Test data for a recording that is shared. Redaction changes personal values before they leave the computer, and
 * a changed value typed on another computer is wrong ("[personal data]" in an address field). So every value the
 * upload would change becomes a variable with no value: whoever runs the test supplies it, from the environment
 * or a data row. Pure: no storage, no network.
 */
import { redactSensitiveText, redactTypedValue, SENSITIVE_LABEL } from '../regression/redact';
import { hashText } from '../ai/text';
import { sanitizeDiagnosticText } from '../shared/typedValue';
import type { ActionItem, TestVariable } from '../types/session';
import { fieldNameOf } from './classify';
import { applyTestData, detectTestData, scrubValues, variableName, variableValueRefs, type DetectedVariable, type ValueRef } from './plan';

/** How a removed value is searched for in text (see ValueRef). */
export function removedMatch(value: string, secret: boolean): ValueRef['match'] {
  if (value.trim().length < MIN_SCRUB_LENGTH) return 'quoted';
  return secret && value.length >= 8 ? undefined : 'word';
}

/** Longer values leave the computer only as a preview (see typedPreview), so they cannot be replayed either. */
const MAX_SHARED_LENGTH = 40;
/** Shorter personal values are replaced only where quoted: "IN" or "12" would rewrite unrelated words. */
const MIN_SCRUB_LENGTH = 3;

const URL_WITH_HIDDEN_PART = /https?:\/\/[^\s?#]*[?#]/i;

/** Whether the value can travel as typed. */
export function keptAsTyped(action: Pick<ActionItem, 'label' | 'elementType'>, value: string): boolean {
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
  const typed = raw.filter((a) => a.kind === 'input' && a.inputValue && !covered.has(a.id) && !['file', 'checkbox'].includes(a.elementType ?? ''));
  const remove = (action: ActionItem) => {
    const value = action.inputValue!;
    covered.add(action.id);
    const key = `personal:${hashText(value)}`;
    const existing = personal.get(key);
    if (existing) {
      existing.actionIds.push(action.id);
      return;
    }
    const fieldLabel = redactSensitiveText(fieldNameOf(action.label));
    const secret = action.elementType === 'password' || SENSITIVE_LABEL.test(action.label);
    const named = variableName(fieldLabel, 'personal', names);
    names.add(named.name);
    personal.set(key, {
      key,
      ...named,
      kind: secret ? 'secret' : 'personal',
      secret,
      fieldLabel,
      defaultValue: '',
      match: removedMatch(value, secret),
      actionIds: [action.id],
    });
  };
  for (const action of typed) if (!keptAsTyped(action, action.inputValue!)) remove(action);

  // A value that is harmless in one field is not when it repeats one removed elsewhere ("Confirm answer", a search).
  for (const action of typed.filter((a) => !covered.has(a.id))) {
    const value = action.inputValue!;
    const same = [...classified, ...personal.values()].find((v) => raw.find((a) => a.id === v.actionIds[0])?.inputValue === value);
    if (same) {
      same.actionIds.push(action.id);
      covered.add(action.id);
    } else if (scrubValues(value, variableValueRefs(raw, [...classified, ...personal.values()])) !== value) {
      remove(action);
    }
  }

  const variables = [...classified, ...personal.values()];
  return {
    actions: applyTestData(actions, variables),
    testData: [...known, ...variables].map(({ name, envName, kind, secret, fieldLabel }) => ({ name, envName, kind, secret, fieldLabel, defaultValue: '' })),
    refs: variableValueRefs(actions, variables)
      .sort((a, b) => b.value.length - a.value.length),
  };
}
