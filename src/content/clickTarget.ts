/**
 * Which element a click was meant for. It walks the event's composed path, not `closest()`, so it also works when
 * the click starts inside a shadow root or on slotted content.
 */

const SUGGESTION = '[role="option"], .s-suggestion, [data-component-type="s-suggestion"], .autocomplete-suggestion, [data-testid*="suggestion"]';
const SEMANTIC = 'button, a, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], summary, input[type="submit"], input[type="button"]';
const ACTION_ATTRIBUTE = '[data-action], [onclick], [tabindex]:not([tabindex="-1"])';

/** The elements a path goes through, innermost first, up to the body. */
export function composedTargets(path: readonly EventTarget[]): Element[] {
  const out: Element[] = [];
  for (const node of path) {
    if (!(node instanceof Element)) continue;
    if (node.localName === 'body' || node.localName === 'html') break;
    out.push(node);
  }
  return out;
}

type OpenOrClosed = (el: Element) => ShadowRoot | null | undefined;

/**
 * An event from inside a closed shadow root shows only its host. Given the extension's way into such a root, this
 * finds the element under the pointer and returns its chain in front of the host.
 */
export function insideClosedRoots(targets: Element[], x: number, y: number, openOrClosed: OpenOrClosed): { targets: Element[]; host: Element | null } {
  let chain = targets;
  let host: Element | null = null;
  for (let depth = 0; depth < 5; depth += 1) {
    const first = chain[0];
    const root = first ? openOrClosed(first) : null;
    if (!first || !root || root.mode !== 'closed') break;
    const inner: Element[] = [];
    for (let el = root.elementFromPoint(x, y); el && el.getRootNode() === root; el = el.parentElement) inner.push(el);
    if (!inner.length) break;
    host ??= first;
    chain = [...inner, ...chain];
  }
  return { targets: chain, host };
}

/** The element to record a click on, or null for a click that is not a step. */
export function findClickable(targets: readonly Element[], view: Window = window): Element | null {
  const raw = targets[0];
  if (!raw) return null;
  const find = (selector: string) => targets.find((el) => el.matches(selector)) ?? null;

  const suggestion = find(SUGGESTION);
  if (suggestion && !suggestion.matches('input, textarea')) return suggestion;
  if (raw.matches('textarea, select, input:not([type="submit"]):not([type="button"])')) return null;

  const semantic = find(SEMANTIC);
  if (semantic) return semantic;

  // A <label> of a form control: the control's own change event records it.
  const label = find('label') as HTMLLabelElement | null;
  if (label && (label.control || label.querySelector('input, select, textarea'))) return null;

  const wrapper = find('.a-button');
  if (wrapper) return wrapper.querySelector('input[type="submit"], input[type="button"], button, a') ?? wrapper;

  const attribute = find(ACTION_ATTRIBUTE);
  if (attribute) return attribute;

  // A drawing surface has no inner elements to name; the clicked point is recorded with it.
  if (raw.localName === 'canvas') return raw;

  const maxArea = view.innerWidth * view.innerHeight * 0.6;
  for (const el of targets.slice(0, 4)) {
    if (view.getComputedStyle(el).cursor !== 'pointer') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width * rect.height <= maxArea) return el;
  }
  return null;
}

/** Where in `el` the pointer was, as fractions of its box; the middle when it has no size. */
export function pointIn(el: Element, x: number, y: number): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 1000) / 1000));
  return r.width > 0 && r.height > 0 ? { x: clamp((x - r.left) / r.width), y: clamp((y - r.top) / r.height) } : { x: 0.5, y: 0.5 };
}
