import { computeAccessibleName, getRole, isInaccessible } from 'dom-accessibility-api';
import { isStableId, looksGenerated, sanitizeDiagnosticText } from '../content/locatorUtils';
import { editingHost } from '../content/editable';
import { counterNameRegex, selectorOf } from './playwright';
import { isRow, rowHasText, uniqueRowKey } from './rowKey';
import type { LocatorOption, LocatorPlan, LocatorStep } from './types';

/** Finds the shadow root of an element, open or closed. In the extension this is `chrome.dom.openOrClosedShadowRoot`. */
export type ShadowRootOf = (el: Element) => ShadowRoot | null;
const openRootOf: ShadowRootOf = (el) => el.shadowRoot;

const memoized = new WeakSet<ShadowRootOf>();
/** A resolver that asks once per element for the length of one walk, however many times the walk revisits it. */
function memoize(shadowRootOf: ShadowRootOf): ShadowRootOf {
  if (shadowRootOf === openRootOf || memoized.has(shadowRootOf)) return shadowRootOf;
  const cache = new Map<Element, ShadowRoot | null>();
  const wrapped: ShadowRootOf = (el) => {
    if (!cache.has(el)) cache.set(el, shadowRootOf(el));
    return cache.get(el) ?? null;
  };
  memoized.add(wrapped);
  return wrapped;
}

const BUILT_IN_HOSTS = new Set(['article', 'aside', 'blockquote', 'body', 'div', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'main', 'nav', 'p', 'section', 'span']);
/** Whether the spec lets this element have a shadow root: a custom element, or one of the built-ins that may. */
export function canHostShadow(el: Element): boolean {
  const tag = el.localName;
  return tag.includes('-') || BUILT_IN_HOSTS.has(tag);
}

/** The root of an element's shadow tree, asking the resolver only for elements that can have one. */
function rootOf(el: Element, shadowRootOf: ShadowRootOf): ShadowRoot | null {
  if (shadowRootOf === openRootOf) return el.shadowRoot;
  try {
    return canHostShadow(el) ? shadowRootOf(el) : null;
  } catch {
    return null;
  }
}

function elements(root: Document | ShadowRoot | Element, shadowRootOf: ShadowRootOf = openRootOf): Element[] {
  const result: Element[] = [];
  // A scope root that is itself a shadow host must also expose its own shadow tree.
  if (root instanceof Element) {
    const own = rootOf(root, shadowRootOf);
    if (own) result.push(...elements(own, shadowRootOf));
  }
  for (const el of Array.from(root.querySelectorAll('*'))) {
    result.push(el);
    const inner = rootOf(el, shadowRootOf);
    if (inner) result.push(...elements(inner, shadowRootOf));
  }
  return result;
}
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
const safe = (value: string) => sanitizeDiagnosticText(value) === value;
/** Text that holds record data (an order number, a date, an amount) and so changes with the data, not the UI. A bare year ("Plan 2025") is a name, not data. */
const DATA_IN_TEXT = /(?!(?:19|20)\d{2}(?!\d))\d{4,}|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b|[$€£₹]\s?\d|\d[\d,]*\.\d{2}\b/;
/** An email address: it names a person or an account, so it goes when the data does. */
const EMAIL_IN_TEXT = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/;
const holdsData = (text: string) => DATA_IN_TEXT.test(text) || EMAIL_IN_TEXT.test(text);
/** A small count at the start or end of a name: "0 Warenkorb", "Cart (3)", "3 items", "99+ Alerts". Not one inside it. */
const COUNT = String.raw`[(\[]?\d{1,3}\+?[)\]]?`;
const LEADING_COUNT = new RegExp(String.raw`^${COUNT}\s+`);
const TRAILING_COUNT = new RegExp(String.raw`\s+${COUNT}$`);
export const COUNTER_REASON = 'The name has a counter that changes with use; matched by its stable words';

/** The name without a count at either end, or null when there is none or too little is left to be a name. */
export function counterStem(name: string): string | null {
  const clean = normalize(name);
  const stem = clean.replace(LEADING_COUNT, '').replace(TRAILING_COUNT, '');
  return stem !== clean && /\p{L}{3}/u.test(stem) ? stem : null;
}

export const COUNTER_FRAGILE_REASON = 'Matches text with a counter that changes with use';
export const DATA_DEPENDENT_REASON = 'Matches text that holds data (a number, date, amount or email address); it changes when the data does';
const GENERATED_TEST_ID_REASON = 'Test ID looks generated per render; it may change on the next load';
const generatedValue = (value: string) => /\d{4,}/.test(value) || value.split(/[-_:.]+/).some(looksGenerated);
const attr = (key: string, value: string) => `[${key}="${CSS.escape(value)}"]`;
/** Test attributes besides `data-testid`, which Playwright's getByTestId() does not read. */
const TEST_ATTRIBUTES = ['data-cy', 'data-test', 'data-qa'];

/** The row's own id attribute. A bare short number is the row's position (AG Grid's default), not the record. */
function rowAttribute(el: Element): LocatorStep | undefined {
  for (const key of ['data-row-id', 'row-id']) {
    const value = el.getAttribute(key);
    if (value && safe(value) && !(key === 'row-id' && /^\d{1,3}$/.test(value))) return { kind: 'css', value: attr(key, value) };
  }
  return undefined;
}

export function matchSteps(steps: LocatorStep[], doc: Document = document, resolver: ShadowRootOf = openRootOf): Element[] {
  const shadowRootOf = memoize(resolver);
  let roots: (Document | Element)[] = [doc];
  for (const step of steps) {
    roots = [...new Set(roots.flatMap((root) => {
      const pool = elements(root, shadowRootOf);
      return pool.filter((el) => {
        if (step.kind === 'css') { try { return el.matches(step.value); } catch { return false; } }
        if (step.kind === 'row') return isRow(el) && rowHasText(el, step.value);
        if (step.kind === 'testId') return el.getAttribute('data-testid') === step.value;
        if (step.kind === 'role') return getRole(el) === step.role && !isInaccessible(el) && (step.counter ? counterNameRegex(step.name).test(computeAccessibleName(el)) : computeAccessibleName(el) === step.name);
        if (step.kind === 'placeholder') return el.getAttribute('placeholder') === step.value;
        if (step.kind === 'label') return el.matches('input, textarea, select, button, [aria-label], [aria-labelledby]') && computeAccessibleName(el) === step.value;
        return normalize(el.textContent ?? '') === step.value && !Array.from(el.children).some((child) => normalize(child.textContent ?? '') === step.value);
      });
    }))];
  }
  return roots as Element[];
}

function cssPath(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  const root = el.getRootNode() as Document | ShadowRoot;
  while (node) {
    if (node.id && isStableId(node.id)) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
    const tag = node.tagName.toLowerCase();
    const siblings = node.parentElement ? Array.from(node.parentElement.children).filter((item) => item.tagName === node!.tagName) : [];
    parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag);
    if (root.querySelectorAll(parts.join(' > ')).length === 1) break;
    node = node.parentElement;
  }
  return parts.join(' > ');
}

function shadowScope(el: Element): LocatorStep[] {
  const root = el.getRootNode();
  if (root instanceof ShadowRoot) return [...shadowScope(root.host), { kind: 'css', value: cssPath(root.host) }];
  return [];
}

/** Matches a frame whose address starts with exactly this origin, not a longer host or port (`https://a.test` is not `https://a.test:8443`). */
const originPrefix = (origin: string) => `iframe:is([src="${origin}"], [src^="${origin}/"], [src^="${origin}?"], [src^="${origin}#"])`;

/**
 * Selector for the <iframe> that holds `win`, written from inside it when the parent is another origin. A frame
 * name without digits is used when there is one; otherwise the frame is the n-th <iframe> whose address starts
 * with its origin (n counted among the parent's frames of that same origin, which are readable from here). The
 * address must end the origin there, so a frame on the same host and another port is not counted or matched.
 * Returns null when `win` itself cannot be read (an ancestor of another origin).
 */
export function crossOriginFrameSelector(win: Window): string | null {
  let origin: string;
  try {
    origin = win.location.origin;
  } catch {
    return null;
  }
  if (!origin || origin === 'null') return null;
  const name = win.name;
  if (name && !/\d/.test(name) && name.length <= 80 && safe(name)) return `iframe[name="${CSS.escape(name)}"]`;
  const parent = win.parent;
  let nth = 0;
  for (let i = 0; i < parent.frames.length; i += 1) {
    const sibling = parent.frames[i];
    if (sibling === win) return `${originPrefix(origin)} >> nth=${nth}`;
    try {
      if (sibling?.location.origin === origin) nth += 1;
    } catch {
      // Another origin: not counted, and not the frame we look for.
    }
  }
  return null;
}

/** Whether the plan's selected candidate finds exactly this element and will survive a layout change. */
export function isSolid(plan: LocatorPlan): boolean {
  const selected = plan.candidates.find((c) => c.id === plan.selectedId);
  return !!selected && selected.matchCount === 1 && !selected.fragile;
}

/** Whether the element sits inside a closed shadow root, at any depth. */
function inClosedRoot(el: Element): boolean {
  let root = el.getRootNode();
  while (root instanceof ShadowRoot) {
    if (root.mode === 'closed') return true;
    root = root.host.getRootNode();
  }
  return false;
}

export function captureLocator(el: Element, documentId: string, options: { shadowRootOf?: ShadowRootOf } = {}): LocatorPlan {
  const shadowRootOf = memoize(options.shadowRootOf ?? openRootOf);
  const doc = el.ownerDocument;
  const candidates: LocatorOption[] = [];
  let volatile = false;
  const add = (steps: LocatorStep[], givenReason: string, givenFragile = false) => {
    // A name or text with record data in it finds this element only while the data stays the same.
    const dataStep = steps.find((st) => (st.kind === 'role' ? holdsData(st.name) : ['text', 'label'].includes(st.kind) && 'value' in st && holdsData(st.value)) || (st.kind === 'css' && EMAIL_IN_TEXT.test(st.value)));
    const generatedId = steps.find((st) => st.kind === 'testId' && generatedValue(st.value));
    // Exact text with a count in it, when the name without the count identifies the element: the count is what changes.
    const counterStep = volatile && steps.find((st) => (st.kind === 'role' ? !st.counter && st.name === name : ['text', 'label'].includes(st.kind) && 'value' in st && counterStem(st.value) !== null));
    const fragile = givenFragile || !!dataStep || !!generatedId || !!counterStep;
    const reason = givenFragile ? givenReason : generatedId ? GENERATED_TEST_ID_REASON : dataStep ? DATA_DEPENDENT_REASON : counterStep ? COUNTER_FRAGILE_REASON : givenReason;
    const matches = matchSteps(steps, doc, shadowRootOf);
    if (!matches.includes(el)) return;
    candidates.push({ id: `candidate-${candidates.length}`, steps, matchCount: matches.length, fragile, reason });
  };
  const testId = el.getAttribute('data-testid');
  if (testId && safe(testId)) add([{ kind: 'testId', value: testId }], 'Explicit test ID');
  for (const key of TEST_ATTRIBUTES) {
    const value = el.getAttribute(key);
    if (value && safe(value)) add([{ kind: 'css', value: attr(key, value) }], generatedValue(value) ? GENERATED_TEST_ID_REASON : 'Explicit test attribute', generatedValue(value));
  }
  const role = getRole(el);
  const name = computeAccessibleName(el);
  const exactStep: LocatorStep | undefined = role && name && safe(name) ? { kind: 'role', role, name } : undefined;
  // A count in the name changes with use. The name's stable words find the element when they find only it; when
  // they find several (Page 1, Page 2) the number is what tells them apart, and the exact name stays.
  const stem = name ? counterStem(name) : null;
  const stemStep: LocatorStep | undefined = role && stem && safe(stem) ? { kind: 'role', role, name: stem, counter: true } : undefined;
  volatile = !!stemStep && matchSteps([stemStep], doc, shadowRootOf).length === 1;
  const semantic = volatile ? stemStep : exactStep;
  // Inside a row without an id, name the row by a value in it. This goes before the plain role, which would
  // find whichever record is left when the table is filtered.
  const row = el.closest('tr, [role="row"]');
  if (row && (semantic || row === el) && !rowAttribute(row) && !row.getAttribute('data-testid')) {
    const key = uniqueRowKey(row, el);
    if (key) add(row === el || !semantic ? [{ kind: 'row', value: key }] : [{ kind: 'row', value: key }, semantic], 'Row with this value');
  }
  if (row && !semantic && row !== el && !rowAttribute(row) && !row.getAttribute('data-testid')) {
    // A custom control in a row has no role or name; its text inside the row still finds it.
    const key = uniqueRowKey(row, el);
    const ownText = normalize(el.textContent ?? '');
    if (key && ownText && ownText.length <= 120 && safe(ownText) && !editingHost(el)) add([{ kind: 'row', value: key }, { kind: 'text', value: ownText }], 'Text inside the row with this value');
  }
  if (semantic) add([semantic], volatile ? COUNTER_REASON : 'Exact role and accessible name');
  if (volatile && exactStep) add([exactStep], 'Exact role and accessible name');
  if (el.matches('input, textarea, select') && name && safe(name) && (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || (el as HTMLInputElement).labels?.length)) add([{ kind: 'label', value: name }], 'Associated label');
  const placeholder = el.getAttribute('placeholder');
  if (placeholder && safe(placeholder)) add([{ kind: 'placeholder', value: placeholder }], 'Exact placeholder');
  const text = normalize(el.textContent ?? '');
  if (!el.matches('input, textarea, select') && !editingHost(el) && text && text.length <= 120 && safe(text)) add([{ kind: 'text', value: text }], 'Exact visible text');
  // Custom controls are named by an attribute only when it is stable.
  for (const key of ['aria-label', 'title', 'alt']) {
    const value = el.getAttribute(key);
    if (value && safe(value) && !generatedValue(value) && !el.matches('input, textarea, select')) add([{ kind: 'css', value: attr(key, value) }], `Exact ${key}`);
  }
  const plainText = !semantic && !el.matches('input, textarea, select') && !editingHost(el) && text && text.length <= 120 && safe(text) ? text : '';
  let ancestor = el.parentElement;
  while (ancestor && ancestor !== doc.documentElement) {
    let scope: LocatorStep | undefined;
    const rowScope = rowAttribute(ancestor);
    const scopeTestId = ancestor.getAttribute('data-testid');
    const ancestorRole = getRole(ancestor);
    const ancestorName = computeAccessibleName(ancestor);
    const testAttribute = TEST_ATTRIBUTES.find((key) => ancestor!.hasAttribute(key) && safe(ancestor!.getAttribute(key)!));
    if (rowScope) scope = rowScope;
    else if (scopeTestId && safe(scopeTestId)) scope = { kind: 'testId', value: scopeTestId };
    else if (testAttribute && !generatedValue(ancestor.getAttribute(testAttribute)!)) scope = { kind: 'css', value: attr(testAttribute, ancestor.getAttribute(testAttribute)!) };
    else if (['dialog', 'form', 'region'].includes(ancestorRole ?? '') && ancestorName && safe(ancestorName)) scope = { kind: 'role', role: ancestorRole!, name: ancestorName };
    if (scope && semantic) add([scope, semantic], 'Scoped to a named container or stable row');
    else if (scope && plainText) add([scope, { kind: 'text', value: plainText }], 'Text inside a named container');
    ancestor = ancestor.parentElement;
  }
  const shadow = shadowScope(el);
  if (shadow.length && semantic) add([...shadow, semantic], 'Scoped to a shadow host');
  if (el.id && isStableId(el.id) && safe(el.id)) add([...shadow, { kind: 'css', value: `#${CSS.escape(el.id)}` }], 'Stable element ID');
  const fieldName = el.getAttribute('name');
  if (fieldName && safe(fieldName) && !generatedValue(fieldName)) add([...shadow, { kind: 'css', value: `${el.tagName.toLowerCase()}${attr('name', fieldName)}` }], 'Named element');
  add([...shadow, { kind: 'css', value: cssPath(el) }], 'DOM position fallback; review after layout changes', true);
  const selected = candidates.find((c) => c.matchCount === 1 && !c.fragile) ?? candidates.find((c) => c.matchCount === 1) ?? candidates[0];
  const frames: string[] = [];
  let unsupported: string | undefined;
  let win: Window | null = doc.defaultView;
  try {
    while (win && win !== win.top) {
      let frame: Element | null = null;
      try {
        frame = win.frameElement;
      } catch {
        frame = null;
      }
      if (frame) {
        const framePath = cssPath(frame);
        if (frame.ownerDocument.querySelectorAll(framePath).length !== 1) { unsupported = 'Frame locator is ambiguous.'; break; }
        frames.unshift(framePath);
      } else {
        // A cross-origin parent (a payment or sign-in widget in the app): its <iframe> element is out of reach,
        // but the parent's frame list is readable, and so are the sibling frames of this frame's own origin.
        const selector = crossOriginFrameSelector(win);
        if (!selector) { unsupported = 'Cross-origin frame ancestry cannot be verified. Review frame context before replay.'; break; }
        frames.unshift(selector);
      }
      win = win.parent;
    }
  } catch { unsupported = 'Cross-origin frame ancestry cannot be verified.'; }
  const closedShadow = inClosedRoot(el);
  return { version: 1, selector: selected ? selectorOf(selected.steps) : '', candidates, selectedId: selected?.id ?? '', frames, documentId, unsupported, ...(closedShadow ? { closedShadow: true as const } : {}) };
}
