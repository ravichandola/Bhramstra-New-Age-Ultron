/**
 * Decides which clicks on plain elements (no button or link semantics) are steps. A content script cannot see the
 * listeners a page added, so it reads signs on the element instead and says how sure it is.
 */
import type { ClickSignal, InferredClick } from '../types/session';

const MAX_NAME = 80;
const MAX_LEVELS = 10;
const MAX_ICON = 64;
const ICON_LABEL_LEVELS = 3;
const DRAG_PX = 8;

const HINT_ATTRIBUTES = new Set(['jsaction', 'x-on:click', '@click', 'v-on:click', 'ng-click', 'hx-get', 'hx-post', 'data-toggle', 'data-bs-toggle', 'aria-haspopup', 'aria-expanded', 'aria-controls']);
const HINT_WORDS = new Set(['btn', 'button', 'clickable', 'toggle', 'chip', 'card', 'tile', 'menu-item']);
/** A class that is one of the words, or a button variant (btn-primary, submit-btn). card-body and card-text are not. */
const hintClass = (el: Element): boolean =>
  (el.getAttribute('class') ?? '').toLowerCase().split(/\s+/).some((c) => HINT_WORDS.has(c) || /^(btn|button)[-_]/.test(c) || /[-_](btn|button)$/.test(c));
const FIELD = 'input, textarea, select, option, label, [contenteditable=""], [contenteditable="true"]';
const LIST = 'ul, ol, [role="list"], [role="listbox"], [role="menu"]';

export interface NoiseInput {
  trusted: boolean;
  detail: number;
  /** The pointer moved more than a few pixels between press and release. */
  moved: boolean;
  selection: Selection | null;
  target: Element;
  x: number;
  y: number;
}

/** Whether a click is not a step at all: a script's click, a key press, text selection, a scrollbar or a drag. */
export function isNoiseClick({ trusted, detail, moved, selection, target, x, y }: NoiseInput): boolean {
  if (!trusted || detail === 0 || detail >= 3 || moved) return true;
  if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
    try {
      if (selection.getRangeAt(0).intersectsNode(target)) return true;
    } catch {
      return true;
    }
  }
  // Only a box that has a size can have a scrollbar; inline elements report none.
  if (target.clientWidth > 0 && target.clientHeight > 0) {
    const r = target.getBoundingClientRect();
    if (x > r.left + target.clientLeft + target.clientWidth || y > r.top + target.clientTop + target.clientHeight) return true;
  }
  return false;
}

/** True when the pointer moved far enough from where it was pressed to be a drag or a selection. */
export const movedFar = (from: { x: number; y: number }, x: number, y: number): boolean => Math.hypot(x - from.x, y - from.y) > DRAG_PX;

export type PlainPick = ({ target: Element } & InferredClick) | { blank: true };

const nameOf = (el: Element): string =>
  (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || el.textContent || '').replace(/\s+/g, ' ').trim();

const hasHint = (el: Element): boolean =>
  el.getAttributeNames().some((n) => HINT_ATTRIBUTES.has(n) || n.startsWith('data-click') || n.startsWith('@click') || n.startsWith('x-on:click')) ||
  hintClass(el);

const isRow = (el: Element): boolean =>
  el.localName === 'tr' || el.getAttribute('role') === 'row' || (el.localName === 'li' && el.parentElement?.closest(LIST) != null);

const isIconTag = (el: Element): boolean => el.localName === 'svg' || el.localName === 'img' || el.localName === 'i';

/** The element to record for a click on a small icon: the nearest named ancestor close by, else the icon. */
function iconTarget(icon: Element): Element {
  let el: Element | null = icon;
  for (let i = 0; i <= ICON_LABEL_LEVELS && el && el.localName !== 'body'; i += 1, el = el.parentElement) {
    if (i > 0 && (el.getAttribute('aria-label') || el.getAttribute('title'))) return el;
  }
  return icon;
}

/**
 * Which element a click on a plain element was meant for, and how sure that is. `targets` is the event's chain,
 * innermost first. `handled` says the click came back defaultPrevented or never arrived: the page acted on it.
 */
export function pickPlainTarget(targets: readonly Element[], view: Window = window, handled = false): PlainPick {
  const chain = targets.slice(0, MAX_LEVELS).filter((el) => el.localName !== 'body' && el.localName !== 'html');
  if (!chain.length || chain.some((el) => el.matches(FIELD))) return { blank: true };
  const viewport = view.innerWidth * view.innerHeight;
  const tooBig = (el: Element, share: number) => {
    const r = el.getBoundingClientRect();
    return r.width * r.height > viewport * share;
  };
  const pointer = (el: Element) => view.getComputedStyle(el).cursor === 'pointer';

  const finish = (target: Element, signals: ClickSignal[]): PlainPick => {
    const all = handled ? [...signals, 'handled' as const] : signals;
    return { target, confidence: all.length ? 'likely' : 'unsure', signals: all };
  };
  const signalsOf = (el: Element): ClickSignal[] => {
    const out: ClickSignal[] = [];
    if (hasHint(el)) out.push('hint');
    if (isRow(el)) out.push('row');
    if (el.getAttribute('tabindex') === '-1') out.push('focusable');
    return out;
  };

  const icon = chain.find((el) => {
    if (!isIconTag(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width <= MAX_ICON && r.height <= MAX_ICON;
  });

  // The outermost pointer element that is not too big; its inner spans inherit the cursor.
  const top = chain.filter((el) => pointer(el) && !tooBig(el, 0.6)).at(-1);
  if (top) {
    const inside = icon && top.contains(icon) && icon !== top;
    return finish(top, ['pointer', ...signalsOf(top), ...(inside ? (['icon'] as const) : [])]);
  }

  const marked = chain.find((el) => signalsOf(el).length > 0 && !tooBig(el, 0.6));
  if (marked) return finish(marked, signalsOf(marked));

  if (icon) return finish(iconTarget(icon), ['icon']);

  const named = chain.find((el) => {
    const name = nameOf(el);
    return name.length > 0 && name.length <= MAX_NAME && !tooBig(el, 0.6);
  });
  if (named) return finish(named, []);
  return { blank: true };
}
