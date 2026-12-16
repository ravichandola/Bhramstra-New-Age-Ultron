import { sanitizeDiagnosticText } from '../content/locatorUtils';

const ROW_ELEMENTS = 'tr, [role="row"]';
const CELLS = 'th, td, [role="rowheader"], [role="cell"], [role="gridcell"]';
const MAX_KEY = 60;

/** Values that change when the data is edited (dates, amounts) or only say where a row sits (a short number). */
const VOLATILE = /^\d{1,3}$|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$|^\d{4}-\d{2}-\d{2}\b|[$€£₹]\s?\d|^-?\d[\d,]*\.\d+$/;

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

export function isRow(el: Element): boolean {
  return el.matches(ROW_ELEMENTS);
}

/** True when some cell or other element inside `row` shows exactly `key`. */
export function rowHasText(row: Element, key: string): boolean {
  return Array.from(row.querySelectorAll('*')).some((node) => normalize(node.textContent ?? '') === key);
}

/** An order number, an email, a ticket id: letters with digits, `#12`, or an address. */
function looksLikeIdentifier(text: string): boolean {
  return /^#\d+$/.test(text) || /^\S+@\S+\.\S+$/.test(text) || (/^\S+$/.test(text) && /\d/.test(text) && /[a-z]/i.test(text));
}

/**
 * The texts that could name `row` as a business record, best first: its row header, then identifiers, then the
 * other cells in order. The cell that holds the target itself is left out.
 */
export function rowKeyCandidates(row: Element, target: Element): string[] {
  const cells = Array.from(row.querySelectorAll(CELLS))
    .filter((cell) => !cell.contains(target))
    .map((cell) => ({ header: cell.matches('[role="rowheader"], th'), text: normalize(cell.textContent ?? '') }))
    .filter(({ text }) => text.length >= 2 && text.length <= MAX_KEY && !VOLATILE.test(text) && sanitizeDiagnosticText(text) === text);
  const score = (c: (typeof cells)[number]) => (c.header ? 0 : looksLikeIdentifier(c.text) ? 1 : 2);
  return [...new Set(cells.sort((a, b) => score(a) - score(b)).map((c) => c.text))];
}
