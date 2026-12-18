import { redactSensitiveText } from '../regression/redact';
import { sanitizeDiagnosticText } from '../shared/typedValue';

const ROW_ELEMENTS = 'tr, [role="row"]';
const CELLS = 'th, td, [role="rowheader"], [role="cell"], [role="gridcell"]';
const MAX_KEY = 60;

/** Values that change when the data is edited (dates, amounts) or only say where a row sits (a short number). */
export const VOLATILE = /^\d{1,3}$|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$|^\d{4}-\d{2}-\d{2}\b|[$€£₹]\s?\d|^-?\d[\d,]*\.\d+$/;

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

export function isRow(el: Element): boolean {
  return el.matches(ROW_ELEMENTS);
}

/** True when some cell or other element inside `row` shows exactly `key`. */
export function rowHasText(row: Element, key: string): boolean {
  return Array.from(row.querySelectorAll('*')).some((node) => normalize(node.textContent ?? '') === key);
}

/** An order number or a ticket id: letters with digits, or `#12`. */
export function looksLikeIdentifier(text: string): boolean {
  return /^#\d+$/.test(text) || (/^\S+$/.test(text) && /\d/.test(text) && /[a-z]/i.test(text));
}

/**
 * The texts that could name `row` as a business record, best first: its row header, then identifiers, then the
 * other cells in order. The cell that holds the target itself is left out.
 */
export function rowKeyCandidates(row: Element, target: Element): string[] {
  const cells = Array.from(row.querySelectorAll(CELLS))
    .filter((cell) => !cell.contains(target))
    .map((cell) => ({ header: cell.matches('[role="rowheader"], th'), text: normalize(cell.textContent ?? '') }))
    .filter(({ text }) => text.length >= 2 && text.length <= MAX_KEY && !VOLATILE.test(text))
    // A key is stored and shared with the step: emails, phone numbers and tokens never become one.
    .filter(({ text }) => sanitizeDiagnosticText(text) === text && redactSensitiveText(text) === text);
  const score = (c: (typeof cells)[number]) => (c.header ? 0 : looksLikeIdentifier(c.text) ? 1 : 2);
  return [...new Set(cells.sort((a, b) => score(a) - score(b)).map((c) => c.text))];
}

const MAX_KEYS_TRIED = 8;
const MAX_ROWS = 3000;

/** The first candidate that only one row shows. The rows are read once, however many candidates there are. */
export function uniqueRowKey(row: Element, target: Element): string | null {
  const keys = rowKeyCandidates(row, target).slice(0, MAX_KEYS_TRIED);
  if (!keys.length) return null;
  const rows = (row.getRootNode() as Document | ShadowRoot).querySelectorAll(ROW_ELEMENTS);
  if (rows.length > MAX_ROWS) return null;
  const counts = new Map(keys.map((key) => [key, 0]));
  for (const other of Array.from(rows)) {
    const shown = new Set(Array.from(other.querySelectorAll('*'), (node) => normalize(node.textContent ?? '')));
    for (const key of keys) if (shown.has(key)) counts.set(key, counts.get(key)! + 1);
  }
  return keys.find((key) => counts.get(key) === 1) ?? null;
}
