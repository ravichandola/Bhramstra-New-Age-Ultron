import { isUnsafePattern } from '../tables/safePattern';
import { PDF_CHECK_TYPES, PDF_COUNT_OPS, PDF_NAME_OPS, PDF_SPEC_MAX_JSON, PDF_TEXT_OPS, PDF_VALUE_MAX } from './types';

const MAX_PATTERN = 200;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function pattern(value: unknown, ignoreCase: unknown, what: string): string[] {
  if (typeof value !== 'string' || !value || value.length > MAX_PATTERN) return [`The ${what} is missing or longer than ${MAX_PATTERN} characters.`];
  if (isUnsafePattern(value)) return ['The pattern repeats a repeated group, which can freeze the check. Simplify it.'];
  try {
    new RegExp(value, ignoreCase ? 'i' : '');
  } catch {
    return [`The ${what} is not a valid regular expression.`];
  }
  return [];
}

function check(v: unknown): string[] {
  if (!isObj(v) || !(PDF_CHECK_TYPES as readonly unknown[]).includes(v.type)) return ['The PDF check type is not supported.'];
  if (v.type === 'text') {
    if (!(PDF_TEXT_OPS as readonly unknown[]).includes(v.op)) return ['The text comparison is not supported.'];
    if (v.op === 'matches') return pattern(v.value, v.ignoreCase, 'pattern');
    return typeof v.value === 'string' && v.value.trim() && v.value.length <= PDF_VALUE_MAX ? [] : [`The text to look for is missing or longer than ${PDF_VALUE_MAX} characters.`];
  }
  if (v.type === 'pageCount') {
    if (!(PDF_COUNT_OPS as readonly unknown[]).includes(v.op)) return ['The page count comparison is not supported.'];
    return Number.isInteger(v.value) && (v.value as number) >= 0 && (v.value as number) <= 100_000 ? [] : ['The page count needs a whole number of 0 or more.'];
  }
  if (!(PDF_NAME_OPS as readonly unknown[]).includes(v.op)) return ['The file name comparison is not supported.'];
  if (v.op === 'matches') return pattern(v.value, false, 'file name pattern');
  return typeof v.value === 'string' && v.value.trim() && v.value.length <= PDF_VALUE_MAX ? [] : ['The file name is missing.'];
}

/**
 * What is wrong with a PDF check, in plain words; empty when it can run. The same rules run in the panel, the
 * console, the companion and (as SQL) the database, so a payload from sync or an edit cannot crash a run.
 */
export function validatePdfSpec(spec: unknown): string[] {
  if (!isObj(spec)) return ['The PDF check is missing.'];
  const problems: string[] = [];
  if (spec.version !== 1) problems.push('The PDF check is from a newer version.');
  if (spec.from !== 'download' && spec.from !== 'opened') problems.push('Say whether the PDF is downloaded or opened.');
  if (spec.name !== undefined) problems.push(...pattern(spec.name, true, 'file name pattern'));
  problems.push(...check(spec.check));
  try {
    if (JSON.stringify(spec).length > PDF_SPEC_MAX_JSON) problems.push('The PDF check is too large.');
  } catch {
    problems.push('The PDF check cannot be read.');
  }
  return problems;
}
