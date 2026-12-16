/**
 * A `<div>` with only a script handler looks like plain text. It counts as a step when the page reacts to the
 * click: something changes around it, the address changes, a request starts, or the caller sees another sign.
 */

const WAIT_MS = 600;
const MAX_NAME = 80;
const SCOPE_LEVELS = 3;

/** Whether `target` is small and named enough to be a control rather than a block of the page. */
export function looksLikeControl(target: Element, view: Window = window): boolean {
  if (target === target.ownerDocument.body || target === target.ownerDocument.documentElement) return false;
  if (target.closest('input, textarea, select, label, [contenteditable=""], [contenteditable="true"]')) return false;
  if ((view.getSelection()?.toString() ?? '').trim()) return false;
  const name = (target.getAttribute('aria-label') || target.textContent || '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > MAX_NAME) return false;
  const rect = target.getBoundingClientRect();
  return rect.width * rect.height <= view.innerWidth * view.innerHeight * 0.6;
}

/** The part of the page whose changes are taken to be an answer to a click on `target`. */
function scopeOf(target: Element): Element {
  let scope = target;
  for (let i = 0; i < SCOPE_LEVELS; i += 1) {
    const parent = scope.parentElement;
    if (!parent || parent === target.ownerDocument.body) break;
    scope = parent;
  }
  return scope;
}

export function createInferredClicks() {
  let pending: { settle: () => void; cancel: () => void } | null = null;
  const flush = () => pending?.settle();
  return {
    flush,
    reset(): void {
      pending?.cancel();
      pending = null;
    },
    /** Waits a moment for a reaction, then calls `onReaction` once. `otherSign` covers what mutations cannot show. */
    watch(target: Element, onReaction: () => void, otherSign: () => boolean = () => false): void {
      flush();
      const href = location.href;
      let changed = false;
      const observer = new MutationObserver(() => {
        changed = true;
      });
      observer.observe(scopeOf(target), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-expanded', 'aria-selected', 'aria-checked', 'aria-pressed', 'data-state'] });
      const entry = {
        cancel: () => observer.disconnect(),
        settle: () => {
          if (pending !== entry) return;
          pending = null;
          changed ||= observer.takeRecords().length > 0;
          observer.disconnect();
          if (changed || location.href !== href || otherSign()) onReaction();
        },
      };
      pending = entry;
      setTimeout(entry.settle, WAIT_MS);
    },
  };
}
