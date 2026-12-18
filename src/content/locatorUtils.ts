import { computeAccessibleName, getRole } from 'dom-accessibility-api';
import { sanitizeDiagnosticText } from '../shared/typedValue';

export { sanitizeDiagnosticText };
/** Prefixes UI libraries and CSS-in-JS tools put on ids they generate per render or per build. */
const GENERATED_PREFIX = /^(ember|yui_|ext-gen|mui-|radix-|headlessui-|react-select-|react-aria|downshift-|rc-[a-z]+-|css-|sc-|jsx-|emotion-|chakra-|mantine-|ng-|cdk-|mat-[a-z-]*-\d|tippy-|popper-|__)/i;

/**
 * A segment that reads like a random token rather than a word: letters and digits interleaved
 * (`83fj2`, `a8Fj2x`, `x9k2`). `item12`, `step-2` and `h1` change letter/digit only once, so they stay stable.
 */
export function looksGenerated(segment: string): boolean {
  if (segment.length < 4 || segment.length > 16) return false;
  const digits = segment.replace(/\D/g, '').length;
  if (digits < 2 || !/[a-z]/i.test(segment)) return false;
  const switches = segment.split('').filter((ch, i, all) => i > 0 && /\d/.test(ch) !== /\d/.test(all[i - 1]!)).length;
  return switches >= 2;
}

/** Words that put a record number after them: "Order 1987", "Invoice #2048", "Ref: 1999". */
const RECORD_MARKER = /(?:^|[^a-z])(?:order|invoice|ticket|ref|reference|case|id|no|number|booking|receipt|txn|transaction|account|customer|user|item|sku)[\s\-_:#.]*$|#\s*$/i;

const MARKER_WINDOW = 48;
/** What may follow a year without making it a code: "1990s", "2020's", "2025th". */
const YEAR_SUFFIX = /^(?:'?s|st|nd|rd|th)(?!\p{L})/iu;

/**
 * Whether `text` holds a number that names a record: any run of 5 or more digits, or of 4 digits unless it stands
 * alone as a year (1900 to 2099, not stuck to letters, "1990s" aside) with no record word or `#` before it.
 * "Plan 2025" and "Copyright 2025" are names; "Order 1987", "Invoice #2048" and "FY2025" are not.
 * No rule can tell every year from every id: a record word that is not in the list, before a lone year-like number,
 * still passes as a year.
 */
export function hasRecordNumber(text: string): boolean {
  for (const match of text.matchAll(/\d+/g)) {
    const run = match[0];
    if (run.length < 4) continue;
    // Only the words just before the number can name it, so a long text is not scanned again for every number.
    const before = text.slice(Math.max(0, match.index - MARKER_WINDOW), match.index);
    const after = text.slice(match.index + run.length, match.index + run.length + 4);
    const stuckAfter = /^\p{L}/u.test(after) && !YEAR_SUFFIX.test(after);
    const year = run.length === 4 && Number(run) >= 1900 && Number(run) <= 2099 && !/\p{L}$/u.test(before) && !stuckAfter;
    if (!year || RECORD_MARKER.test(before)) return true;
  }
  return false;
}

export function isStableId(id: string): boolean {
  if (!id) return false;
  if (id.startsWith(':') || id.includes(':r')) return false;
  if (GENERATED_PREFIX.test(id)) return false;
  if (/\d{4,}/.test(id)) return false;
  if (/[a-f0-9]{8,}/i.test(id)) return false;
  // `btn-83fj2`, `Button_root__a8Fj2`: a word plus a generated suffix is regenerated on every load or build.
  if (id.split(/[-_:.]+/).some(looksGenerated)) return false;
  return true;
}

export function getAccessibleName(el: Element): string {
  return computeAccessibleName(el);
}

export function getImplicitRole(el: Element): string | null {
  return getRole(el);
}

export function buildUniqueCssPath(el: Element): string | null {
  const parts: string[] = [];
  let current: Element | null = el;
  while (
    current &&
    current.nodeType === Node.ELEMENT_NODE &&
    current.tagName.toLowerCase() !== 'html'
  ) {
    const tag = current.tagName.toLowerCase();
    if (
      current.id &&
      isStableId(current.id) &&
      document.querySelectorAll(`#${CSS.escape(current.id)}`).length === 1
    ) {
      parts.unshift(`#${CSS.escape(current.id)}`);
      break;
    }
    const parent: Element | null = current.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter(
        (c) => c.tagName.toLowerCase() === tag
      );
      if (siblings.length > 1) {
        const index = siblings.indexOf(current) + 1;
        parts.unshift(`${tag}:nth-of-type(${index})`);
      } else {
        parts.unshift(tag);
      }
    } else {
      parts.unshift(tag);
    }
    const candidate = parts.join(' > ');
    if (document.querySelectorAll(candidate).length === 1) {
      return candidate;
    }
    current = parent;
  }
  return parts.length > 0 ? parts.join(' > ') : null;
}
