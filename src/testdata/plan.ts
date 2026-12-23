import { typedForms } from '../shared/typedValue';
import { hashText } from '../ai/text';
import type { ActionItem, RecordingSession, TestVariable } from '../types/session';
import { classifyValue, fieldNameOf, type DataKind } from './classify';

export type { DataKind } from './classify';

type PlanAction = Pick<ActionItem, 'id' | 'kind' | 'label' | 'result' | 'elementType' | 'inputValue'>;

/** A variable found in a recording. `key` identifies kind + value so the same value reuses one variable. */
export interface DetectedVariable extends TestVariable {
  key: string;
  actionIds: string[];
}

export const VARIABLE_NAME = /^[a-z][A-Za-z0-9]{1,23}$/;
/** Name overrides (e.g. suggested by AI), keyed by DetectedVariable.key. Invalid names are ignored. */
export type VariableNameOverrides = Record<string, string>;

const KIND_DEFAULT_NAME: Record<DataKind, string> = {
  email: 'email', phone: 'phone', card: 'cardNumber', otp: 'otp', token: 'token', secret: 'secret', personal: 'value',
};
const NOT_FILLABLE = new Set(['file', 'dropdown', 'checkbox']);

function toCamelCase(text: string): string {
  const words = text.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const joined = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase())).join('');
  return joined.replace(/^[0-9]+/, '').slice(0, 24);
}

export function envNameFor(name: string): string {
  return `TEST_${name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()}`;
}

function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let n = 2; used.has(name); n += 1) name = `${base.slice(0, 22)}${n}`;
  used.add(name);
  return name;
}

/** A free variable name for a field, and its environment variable. TEST_ENV is taken: it picks the environment. */
export function variableName(fieldLabel: string, kind: DataKind, taken: ReadonlySet<string>, wanted?: string): { name: string; envName: string } {
  const base = wanted && VARIABLE_NAME.test(wanted) ? wanted : toCamelCase(fieldLabel) || KIND_DEFAULT_NAME[kind];
  const name = uniqueName(VARIABLE_NAME.test(base) ? base : KIND_DEFAULT_NAME[kind], new Set([...taken, 'env']));
  return { name, envName: envNameFor(name) };
}

export function detectTestData(actions: readonly PlanAction[], overrides: VariableNameOverrides = {}, taken: ReadonlySet<string> = new Set()): DetectedVariable[] {
  const byKey = new Map<string, DetectedVariable>();
  const usedNames = new Set(taken);
  for (const action of actions) {
    const value = action.inputValue;
    if (action.kind !== 'input' || !value || NOT_FILLABLE.has(action.elementType ?? '')) continue;
    const fieldLabel = fieldNameOf(action.label);
    const found = classifyValue(value, fieldLabel);
    if (!found) continue;
    const key = `${found.kind}:${hashText(value)}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.actionIds.push(action.id);
      continue;
    }
    const { name, envName } = variableName(fieldLabel, found.kind, usedNames, overrides[key]);
    usedNames.add(name);
    byKey.set(key, {
      key,
      name,
      envName,
      kind: found.kind,
      secret: found.secret,
      fieldLabel,
      defaultValue: found.secret ? '' : value, // a secret value never leaves the recorded session
      actionIds: [action.id],
    });
  }
  return [...byKey.values()];
}

const replaceAll = (text: string, value: string, ref: string) =>
  typedForms(value).reduce((out, form) => out.split(`"${form}"`).join(ref).split(form).join(ref), text);

/** A recorded value and the `TEST_DATA.<name>` reference that stands in for it. */
export interface ValueRef {
  value: string;
  ref: string;
}

export function variableValueRefs(actions: readonly PlanAction[], variables: readonly DetectedVariable[]): ValueRef[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  return variables.flatMap((variable) => {
    const value = byId.get(variable.actionIds[0] ?? '')?.inputValue;
    return value ? [{ value, ref: `TEST_DATA.${variable.name}` }] : [];
  });
}

/** Replaces every known typed value in free text (error messages, page text) so reports can be shared safely. */
export function scrubValues(text: string, refs: readonly ValueRef[]): string {
  return refs.reduce((out, { value, ref }) => replaceAll(out, value, ref), text);
}

/** Rewrites the steps that use a variable: the value is replaced by `TEST_DATA.<name>` everywhere it is shown. */
export function applyTestData<T extends PlanAction & { aiLabel?: string }>(
  actions: readonly T[],
  variables: readonly DetectedVariable[]
): Array<T & { dataRef?: string }> {
  const byAction = new Map<string, DetectedVariable>();
  for (const variable of variables) for (const id of variable.actionIds) byAction.set(id, variable);
  return actions.map((action) => {
    const variable = byAction.get(action.id);
    const value = action.inputValue;
    if (!variable || !value) return action;
    const ref = `TEST_DATA.${variable.name}`;
    return {
      ...action,
      label: replaceAll(action.label, value, ref),
      result: replaceAll(action.result, value, ref),
      ...(action.aiLabel ? { aiLabel: replaceAll(action.aiLabel, value, ref) } : {}),
      inputValue: ref,
      dataRef: variable.name,
    };
  });
}

/** Overlays the variable list as `session.testData`; exporters read that field and know nothing about detection. */
export function applyTestVariables<T extends Pick<RecordingSession, 'id'>>(
  session: T,
  variables: readonly DetectedVariable[]
): T & { testData?: TestVariable[] } {
  if (variables.length === 0) return session;
  return {
    ...session,
    testData: variables.map(({ name, envName, kind, secret, fieldLabel, defaultValue }) => ({ name, envName, kind, secret, fieldLabel, defaultValue })),
  };
}
