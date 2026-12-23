import { typedForms } from '../shared/typedValue';
import { hashText } from '../ai/text';
import type { ActionItem, RecordingSession, TestVariable } from '../types/session';
import { redactSensitiveText } from '../regression/redact';
import { classifyValue, fieldNameOf, type DataKind } from './classify';

export type { DataKind } from './classify';

type PlanAction = Pick<ActionItem, 'id' | 'kind' | 'label' | 'result' | 'elementType' | 'inputValue'>;

/** A variable found in a recording. `key` identifies kind + value so the same value reuses one variable. */
export interface DetectedVariable extends TestVariable {
  key: string;
  /** How its value is searched for in text; see ValueRef. */
  match?: ValueRef['match'];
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
    // The label can itself hold personal data, and it names the variable.
    const safeLabel = redactSensitiveText(fieldLabel);
    const key = `${found.kind}:${hashText(value)}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.actionIds.push(action.id);
      continue;
    }
    const { name, envName } = variableName(safeLabel, found.kind, usedNames, overrides[key]);
    usedNames.add(name);
    byKey.set(key, {
      key,
      name,
      envName,
      kind: found.kind,
      secret: found.secret,
      fieldLabel: safeLabel,
      // A short secret (a CVV, a code) is also part of longer numbers that have nothing to do with it.
      ...(found.secret && value.length < 8 ? { match: 'word' as const } : {}),
      defaultValue: found.secret ? '' : value, // a secret value never leaves the recorded session
      actionIds: [action.id],
    });
  }
  return [...byKey.values()];
}

/** A recorded value and the `TEST_DATA.<name>` reference that stands in for it. */
export interface ValueRef {
  value: string;
  ref: string;
  /**
   * Where the value is replaced: anywhere (default), only as a whole word ("Ann" is not part of "Annual"), or only
   * between quotes (one or two characters would rewrite unrelated text).
   */
  match?: 'word' | 'quoted';
}

const escapeForRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** Scripts that put spaces between words. Others (Japanese, Thai, ...) have no word edge to check. */
const WORD_CHARS = '[\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{N}]';
const WORD_CHAR = new RegExp(WORD_CHARS, 'u');
/** Text the page shows cut short (checks keep 120 characters) still starts the same way. */
const LONG_VALUE = 40;
const LONG_HEAD = 30;

function scrubCut(text: string, value: string, ref: string): string {
  const head = value.slice(0, LONG_HEAD);
  let out = text;
  for (let at = out.indexOf(head); at !== -1; at = out.indexOf(head, at + ref.length)) {
    let end = head.length;
    while (end < value.length && out[at + end] === value[end]) end += 1;
    if (out[at + end] === '…') end += 1;
    out = out.slice(0, at) + ref + out.slice(at + end);
  }
  return out;
}

/** Every way a value can appear: as typed, as a label preview, and as it is written inside an address. */
function writtenForms(value: string): string[] {
  let encoded: string[] = [];
  try {
    const url = encodeURIComponent(value);
    encoded = [url, url.replace(/%20/g, '+'), encodeURI(value)];
  } catch {
    // A lone surrogate cannot be in an address.
  }
  return [...new Set([...typedForms(value), ...encoded])].filter(Boolean);
}

export function variableValueRefs(actions: readonly PlanAction[], variables: readonly DetectedVariable[]): ValueRef[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  return variables.flatMap((variable) => {
    const value = byId.get(variable.actionIds[0] ?? '')?.inputValue;
    return value ? [{ value, ref: `TEST_DATA.${variable.name}`, ...(variable.match ? { match: variable.match } : {}) }] : [];
  });
}

/**
 * Replaces every known typed value in free text (error messages, page text) so reports can be shared safely.
 * One pass over the text, and existing references are left alone, so one value never rewrites another's reference.
 */
export function scrubValues(text: string, refs: readonly ValueRef[], keepQuotes = false): string {
  const found = new Map<string, string>();
  const patterns: Array<[length: number, pattern: string]> = [];
  const add = (match: string, ref: string, pattern: string) => {
    if (found.has(match)) return;
    found.set(match, ref);
    patterns.push([match.length, pattern]);
  };
  for (const { value, ref, match } of refs) {
    for (const form of writtenForms(value)) {
      // A step label drops the quotes around a value; text compared with the page keeps the page's own.
      add(`"${form}"`, keepQuotes ? `"${ref}"` : ref, escapeForRegExp(`"${form}"`));
      if (match === 'quoted') continue;
      const before = match === 'word' && WORD_CHAR.test(form[0]!) ? `(?<!${WORD_CHARS})` : '';
      const after = match === 'word' && WORD_CHAR.test(form[form.length - 1]!) ? `(?!${WORD_CHARS})` : '';
      add(form, ref, `${before}${escapeForRegExp(form)}${after}`);
    }
  }
  if (patterns.length === 0) return text;
  const any = patterns.sort((a, b) => b[0] - a[0]).map(([, pattern]) => pattern);
  const out = text.replace(new RegExp(['TEST_DATA\\.\\w+', ...any].join('|'), 'gu'), (hit) => found.get(hit) ?? hit);
  return refs
    .filter((r) => r.match !== 'quoted' && r.value.length > LONG_VALUE)
    .reduce((done, { value, ref }) => [value, value.replace(/\s+/g, ' ').trim()].reduce((t, v) => scrubCut(t, v, ref), done), out);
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
    const scrub = (text: string) => scrubValues(text, [{ value, ref, match: variable.match }]);
    return {
      ...action,
      label: scrub(action.label),
      result: scrub(action.result),
      ...(action.aiLabel ? { aiLabel: scrub(action.aiLabel) } : {}),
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
