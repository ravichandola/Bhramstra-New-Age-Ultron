/** Menu and list options: some widgets act on press and remove the option, so no click ever reaches it. */
export const OPTION_LIKE = '[role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="treeitem"], .autocomplete-suggestion';

/**
 * Remembers a pressed option. If it leaves the page without being clicked, what was captured at press time is
 * handed to `onRemoved`.
 */
export function createPressTracker<T>(onRemoved: (captured: T) => void, delayMs = 300) {
  let pressed: { element: Element; captured: T } | null = null;
  /** Hands over the pressed option if it has left the page. Called before any later step, to keep their order. */
  const flush = (): void => {
    const held = pressed;
    if (!held || held.element.isConnected) return;
    pressed = null;
    onRemoved(held.captured);
  };
  return {
    flush,
    press(element: Element, capture: () => T): void {
      pressed = { element, captured: capture() };
    },
    clicked(element: Element | null): void {
      if (pressed && pressed.element === element) pressed = null;
    },
    release(): void {
      const held = pressed;
      if (!held) return;
      setTimeout(() => {
        if (pressed !== held) return;
        flush();
        pressed = null;
      }, delayMs);
    },
  };
}
