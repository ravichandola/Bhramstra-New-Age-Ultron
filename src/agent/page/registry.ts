/**
 * Maps the element numbers the model sees to live DOM nodes. Kept in memory instead of stamping attributes on the
 * page, so observing never changes the app under test (and never pollutes the recorder's selectors).
 */
const registry = new Map<number, Element>();

export function resetRegistry(): void {
  registry.clear();
}

export function registerElement(id: number, el: Element): void {
  registry.set(id, el);
}

export function lookupElement(id: number): Element | undefined {
  const el = registry.get(id);
  return el && el.isConnected ? el : undefined;
}
