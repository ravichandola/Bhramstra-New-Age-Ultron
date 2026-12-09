import type { ActionOutcome, CountChange, OutcomeSignal } from '../types/session';
import { buildUniqueCssPath, isStableId, sanitizeDiagnosticText } from './locatorUtils';

/** What a page looks like at one moment, reduced to things worth asserting on. */
export interface PageSnapshot {
  path: string;
  title: string;
  signals: OutcomeSignal[];
}

const SIGNAL_SELECTORS: Array<{ role: OutcomeSignal['role']; css: string }> = [
  { role: 'dialog', css: '[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"]' },
  { role: 'alert', css: '[role="alert"], [role="status"], [aria-live="assertive"], [aria-errormessage], [class*="toast" i], [class*="snackbar" i], [class*="error-message" i], [class*="field-error" i], [class*="form-error" i], [class*="invalid-feedback" i]' },
  { role: 'heading', css: 'h1, h2, h3' },
];

const MAX_PER_ROLE = 12;

/**
 * Framework plumbing that looks like a message but is not part of the app's behavior, e.g. the
 * visually hidden live region Next.js uses to announce route changes.
 */
const NOISE_SELECTOR = '#__next-route-announcer__, next-route-announcer, [id*="route-announcer" i], [class*="route-announcer" i], [data-nextjs-toast], [data-nextjs-dialog-overlay]';
const MAX_TEXT = 80;

export type VisibilityCheck = (el: Element) => boolean;

/** Real layout-based check. Tests that run without layout (jsdom) pass their own. */
export const defaultIsVisible: VisibilityCheck = (el) => {
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

function signalText(el: Element): string {
  const raw = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
  return sanitizeDiagnosticText(raw).slice(0, MAX_TEXT);
}

const MAX_CONTAINERS = 10;
const ROW_CONTAINERS: Array<{ css: string; items: string }> = [
  { css: 'table', items: ' tbody tr' },
  { css: 'ul, ol', items: ' > li' },
  { css: '[role="grid"], [role="table"]', items: ' [role="row"]' },
  { css: '[role="list"], [role="listbox"]', items: ' > [role="listitem"], [role="option"]' },
];

function containerName(el: Element, selector: string): string {
  const label = el.getAttribute('aria-label') || el.querySelector('caption')?.textContent;
  if (label?.trim()) return sanitizeDiagnosticText(label.replace(/\s+/g, ' ').trim()).slice(0, 50);
  let prev: Element | null = el;
  while (prev && !(prev.previousElementSibling && /^H[1-6]$/.test(prev.previousElementSibling.tagName))) prev = prev.parentElement;
  const heading = prev?.previousElementSibling?.textContent?.replace(/\s+/g, ' ').trim();
  return heading ? sanitizeDiagnosticText(heading).slice(0, 50) : selector;
}

/** Tables and lists with their current item count, so adding/removing a row can be asserted. */
function collectRowSignals(doc: Document, isVisible: VisibilityCheck): OutcomeSignal[] {
  const out: OutcomeSignal[] = [];
  for (const { css, items } of ROW_CONTAINERS) {
    for (const el of Array.from(doc.querySelectorAll(css))) {
      if (out.length >= MAX_CONTAINERS) return out;
      if (!isVisible(el)) continue;
      const stable = stableSelector(el, doc);
      if (!stable) continue;
      const path = stable.selector;
      // Items selector must be scoped to this container, one clause per alternative.
      const itemSelector = items.split(', ').map((part) => `${path}${part.startsWith(' ') || part.startsWith('>') ? '' : ' '}${part}`.replace(/\s+/g, ' ')).join(', ');
      let count = 0;
      try {
        count = doc.querySelectorAll(itemSelector).length;
      } catch {
        continue;
      }
      out.push({ role: 'rows', text: containerName(el, path), selector: itemSelector, count, ...(stable.fragile ? { fragile: true } : {}) });
    }
  }
  return out;
}

const TEST_ID_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'];

/**
 * A selector that survives layout and styling changes, best first: test id, stable id, aria-label,
 * and only then a position-based path (flagged fragile so the reviewer and the export can say so).
 */
export function stableSelector(el: Element, doc: Document = document): { selector: string; fragile: boolean } | null {
  const unique = (css: string) => {
    try {
      return doc.querySelectorAll(css).length === 1;
    } catch {
      return false;
    }
  };
  for (const attr of TEST_ID_ATTRS) {
    const value = el.getAttribute(attr);
    if (!value) continue;
    const css = `[${attr}="${CSS.escape(value)}"]`;
    if (unique(css)) return { selector: css, fragile: false };
  }
  if (el.id && isStableId(el.id)) {
    const css = `#${CSS.escape(el.id)}`;
    if (unique(css)) return { selector: css, fragile: false };
  }
  const label = el.getAttribute('aria-label');
  if (label) {
    const css = `${el.tagName.toLowerCase()}[aria-label="${CSS.escape(label)}"]`;
    if (unique(css)) return { selector: css, fragile: false };
  }
  try {
    const path = buildUniqueCssPath(el);
    return path ? { selector: path, fragile: true } : null;
  } catch {
    return null;
  }
}

export function takeSnapshot(
  doc: Document = document,
  loc: Location = location,
  isVisible: VisibilityCheck = defaultIsVisible
): PageSnapshot {
  const signals: OutcomeSignal[] = [];
  const seen = new Set<string>();
  for (const { role, css } of SIGNAL_SELECTORS) {
    let count = 0;
    for (const el of Array.from(doc.querySelectorAll(css))) {
      if (count >= MAX_PER_ROLE) break;
      const text = signalText(el);
      const key = `${role}|${text}`;
      if (!text || seen.has(key) || el.closest(NOISE_SELECTOR) || !isVisible(el)) continue;
      seen.add(key);
      count += 1;
      const stable = stableSelector(el, doc);
      signals.push({ role, text, ...(stable ? { selector: stable.selector } : {}), ...(stable?.fragile ? { fragile: true } : {}) });
    }
  }
  signals.push(...collectRowSignals(doc, isVisible));
  return { path: `${loc.pathname || '/'}${loc.search || ''}`, title: doc.title, signals };
}

/** Compare before/after. Returns null when nothing observable changed. */
export function diffSnapshots(before: PageSnapshot, after: PageSnapshot): ActionOutcome | null {
  const key = (s: OutcomeSignal) => `${s.role}|${s.text}`;
  const plain = (list: OutcomeSignal[]) => list.filter((s) => s.role !== 'rows');
  const was = new Set(plain(before.signals).map(key));
  const is = new Set(plain(after.signals).map(key));
  const appeared = plain(after.signals).filter((s) => !was.has(key(s)));
  const disappeared = plain(before.signals).filter((s) => !is.has(key(s)));
  const rowsBefore = new Map(before.signals.filter((s) => s.role === 'rows').map((s) => [s.selector, s.count ?? 0]));
  const countChanged: CountChange[] = after.signals
    .filter((s) => s.role === 'rows' && s.selector)
    .map((s) => ({ text: s.text, selector: s.selector!, from: rowsBefore.get(s.selector) ?? 0, to: s.count ?? 0, ...(s.fragile ? { fragile: true } : {}) }))
    .filter((c) => c.from !== c.to)
    .slice(0, 4);
  const urlChangedTo = after.path !== before.path ? after.path : undefined;
  const titleChangedTo = after.title !== before.title && after.title ? after.title : undefined;
  if (!urlChangedTo && !titleChangedTo && appeared.length === 0 && disappeared.length === 0 && countChanged.length === 0) return null;
  return {
    ...(urlChangedTo ? { urlChangedTo } : {}),
    ...(titleChangedTo ? { titleChangedTo } : {}),
    appeared: appeared.slice(0, 6),
    disappeared: disappeared.slice(0, 6),
    ...(countChanged.length ? { countChanged } : {}),
  };
}

/**
 * Resolve once the page has stopped changing (no DOM mutation for `quietMs`), but never sooner
 * than `minMs` or later than `maxMs`. A slow API response is therefore waited for, a static page is not.
 */
export function waitForQuiet(
  doc: Document = document,
  { quietMs = 350, minMs = 200, maxMs = 5000 } = {}
): { done: Promise<void>; cancel: () => void } {
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  const started = Date.now();
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  const observer = new MutationObserver(() => arm());
  const end = () => {
    observer.disconnect();
    clearTimeout(quietTimer);
    clearTimeout(maxTimer);
    finish();
  };
  const arm = () => {
    clearTimeout(quietTimer);
    const wait = Math.max(quietMs, minMs - (Date.now() - started));
    quietTimer = setTimeout(end, wait);
  };
  const maxTimer = setTimeout(end, maxMs);
  observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  arm();
  return { done, cancel: end };
}
