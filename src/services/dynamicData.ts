/**
 * Recorded values that are only right on the day, or only once. Detected without asking the user anything:
 *
 * - Dates near the recording day (a booking for tomorrow, a report for today) are replayed relative to the day
 *   the test runs, in the recorded format. Dates far from it (a birth date) stay as recorded.
 * - The email and username typed into a sign-up form get a per-run suffix, so a second run, a retry or a
 *   parallel run never meets "already exists". The same value is used everywhere the test repeats it.
 *
 * The exporter turns any text through `valueExpression`, which returns a TypeScript expression.
 */
import { fieldNameOf } from '../testdata/classify';
import type { ActionItem, RecordingSession } from '../types/session';

/** Dates further than this from the recording day are data (birth date, contract date), not "today + n". */
export const RELATIVE_DATE_WINDOW_DAYS = 60;

const DAY_MS = 86_400_000;
const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})(?![\d])/g;
const NUMERIC_DATE = /\b(\d{1,2})([/.-])(\d{1,2})\2(\d{4})\b/g;

export interface DateMatch {
  /** The recorded text of the date. */
  text: string;
  index: number;
  days: number;
  /** YYYY, MM, DD, M, D tokens and the recorded separators. */
  format: string;
}

function dayNumber(year: number, month: number, day: number): number | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const t = Date.UTC(year, month - 1, day);
  const d = new Date(t);
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? Math.round(t / DAY_MS) : null;
}

function recordedDay(recordedAt: number): number {
  const r = new Date(recordedAt);
  return Math.round(Date.UTC(r.getFullYear(), r.getMonth(), r.getDate()) / DAY_MS);
}

/** Every date in `text` within the window of the recording day, with how many days from it. */
export function findRelativeDates(text: string, recordedAt: number): DateMatch[] {
  if (!Number.isFinite(recordedAt) || recordedAt <= 0) return [];
  const today = recordedDay(recordedAt);
  const found: DateMatch[] = [];
  for (const m of text.matchAll(ISO_DATE)) {
    const n = dayNumber(Number(m[1]), Number(m[2]), Number(m[3]));
    if (n !== null && Math.abs(n - today) <= RELATIVE_DATE_WINDOW_DAYS) found.push({ text: m[0], index: m.index ?? 0, days: n - today, format: 'YYYY-MM-DD' });
  }
  for (const m of text.matchAll(NUMERIC_DATE)) {
    const [whole, a, sep, b, year] = m as unknown as [string, string, string, string, string];
    const token = (part: string, unit: 'D' | 'M') => (part.length === 2 ? `${unit}${unit}` : unit);
    // 10/12/2026 reads as 10 December or October 12: take the reading closest to the recording day.
    const readings = [
      { n: dayNumber(Number(year), Number(b), Number(a)), format: `${token(a, 'D')}${sep}${token(b, 'M')}${sep}YYYY` },
      { n: dayNumber(Number(year), Number(a), Number(b)), format: `${token(a, 'M')}${sep}${token(b, 'D')}${sep}YYYY` },
    ].filter((r): r is { n: number; format: string } => r.n !== null);
    const best = readings.sort((x, y) => Math.abs(x.n - today) - Math.abs(y.n - today))[0];
    if (best && Math.abs(best.n - today) <= RELATIVE_DATE_WINDOW_DAYS) found.push({ text: whole, index: m.index ?? 0, days: best.n - today, format: best.format });
  }
  return found.sort((x, y) => x.index - y.index);
}

const SIGNUP = /sign[\s_-]?up|register|registration|create[\s_-]?(an[\s_-]?)?account|join|onboard|enrol/i;
const IDENTITY_FIELD = /e-?mail|user\s?name|login\s?id|user\s?id|handle|nick\s?name/i;

/**
 * The typed identities of a sign-up: an email or username typed on a sign-up page (by route, page name or
 * the button that submits it). Returns the recorded inline values, and the TEST_DATA variables, to make unique.
 */
export function signupValues(
  session: Pick<RecordingSession, 'entryRoute' | 'testData'>,
  steps: readonly ActionItem[],
  routeOf: (a: ActionItem) => string | undefined
): { inline: Set<string>; variables: Set<string> } {
  const inline = new Set<string>();
  const variables = new Set<string>();
  let route = session.entryRoute;
  for (const [i, action] of steps.entries()) {
    if (action.kind === 'navigation') route = routeOf(action) ?? route;
    if (action.kind !== 'input' || !action.inputValue || ['file', 'dropdown', 'checkbox', 'password'].includes(action.elementType ?? '')) continue;
    const field = fieldNameOf(action.label);
    const variable = action.dataRef ? session.testData?.find((v) => v.name === action.dataRef) : undefined;
    if (variable?.secret) continue;
    const identity = action.elementType === 'email' || IDENTITY_FIELD.test(field) || variable?.kind === 'email';
    if (!identity) continue;
    const submit = steps.slice(i + 1, i + 12).find((a) => a.kind === 'click');
    const inSignup = SIGNUP.test(route) || SIGNUP.test(action.pageName ?? '') || (!!submit && SIGNUP.test(submit.label));
    if (!inSignup) continue;
    if (variable) variables.add(variable.name);
    else inline.add(action.inputValue);
  }
  return { inline, variables };
}

export interface DynamicData {
  recordedAt: number;
  /** Recorded inline values that get the per-run suffix. */
  unique: Set<string>;
  /** TEST_DATA variables whose default gets the per-run suffix. */
  uniqueVariables: Set<string>;
  /** Set while writing: which helpers the spec uses. */
  used: { date: boolean; unique: boolean };
}

/** Text placed inside a generated template literal: it must never close it or start `${`. */
const inTemplate = (text: string) => text.replace(/[`\\]/g, '\\$&').replace(/\$\{/g, '\\${');

/** A TypeScript expression for recorded text: a plain string, or one built from relative dates and unique values. */
export function valueExpression(text: string, data: DynamicData | undefined): string {
  if (!data) return JSON.stringify(text);
  type Part = { index: number; length: number; expr: string };
  const parts: Part[] = [];
  const taken = (index: number, length: number) => parts.some((p) => index < p.index + p.length && p.index < index + length);
  for (const value of [...data.unique].sort((a, b) => b.length - a.length)) {
    for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + value.length)) {
      if (!taken(at, value.length)) parts.push({ index: at, length: value.length, expr: `unique(${JSON.stringify(value)})` });
    }
  }
  for (const d of findRelativeDates(text, data.recordedAt)) {
    if (!taken(d.index, d.text.length)) parts.push({ index: d.index, length: d.text.length, expr: `relativeDate(${d.days}, ${JSON.stringify(d.format)})` });
  }
  if (parts.length === 0) return JSON.stringify(text);
  parts.sort((a, b) => a.index - b.index);
  for (const p of parts) {
    if (p.expr.startsWith('unique(')) data.used.unique = true;
    else data.used.date = true;
  }
  if (parts.length === 1 && parts[0]!.index === 0 && parts[0]!.length === text.length) return parts[0]!.expr;
  let out = '`';
  let at = 0;
  for (const p of parts) {
    out += `${inTemplate(text.slice(at, p.index))}\${${p.expr}}`;
    at = p.index + p.length;
  }
  return `${out}${inTemplate(text.slice(at))}\``;
}

/** The helpers a spec uses, placed before TEST_DATA. */
export function dynamicDataHelperLines(used: { date: boolean; unique: boolean }): string[] {
  return [
    ...(used.date
      ? [
          '// Dates near the recording day replay relative to the day the test runs, in the recorded format.',
          'const relativeDate = (days: number, format: string) => {',
          '  const d = new Date();',
          '  d.setDate(d.getDate() + days);',
          "  const pad = (n: number) => String(n).padStart(2, '0');",
          "  return format.replace(/YYYY|MM|DD|M|D/g, (t) => (t === 'YYYY' ? String(d.getFullYear()) : t === 'MM' ? pad(d.getMonth() + 1) : t === 'DD' ? pad(d.getDate()) : t === 'M' ? String(d.getMonth() + 1) : String(d.getDate())));",
          '};',
        ]
      : []),
    ...(used.unique
      ? [
          '// Sign-up details get a per-run suffix so a rerun, retry or parallel run never hits "already exists".',
          '// Emails keep the same inbox (name+suffix@domain). Set UNIQUE_DATA=0 to type the recorded values.',
          "const RUN_ID = (process.env.RUN_ID ?? `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`).replace(/[^a-z0-9]/gi, '').slice(-6);",
          "const unique = (value: string) => (process.env.UNIQUE_DATA === '0' ? value : value.includes('@') ? value.replace('@', `+${RUN_ID}@`) : `${value}${RUN_ID}`);",
        ]
      : []),
    ...(used.date || used.unique ? [''] : []),
  ];
}
