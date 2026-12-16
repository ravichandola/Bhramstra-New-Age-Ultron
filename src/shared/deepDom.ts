/** Walking a page as a person sees it: into open shadow roots and into frames of the same origin. */

function documentOf(frame: Element): Document | null {
  try {
    return (frame as HTMLIFrameElement).contentDocument ?? null;
  } catch {
    return null;
  }
}

/** `querySelectorAll` that also looks inside open shadow roots and same-origin frames, in page order. */
export function deepQueryAll(root: Document | ShadowRoot | Element, selector: string): Element[] {
  const out: Element[] = [];
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.matches(selector)) out.push(el);
    if (el.shadowRoot) out.push(...deepQueryAll(el.shadowRoot, selector));
    if (el.localName === 'iframe' || el.localName === 'frame') {
      const inner = documentOf(el);
      if (inner) out.push(...deepQueryAll(inner, selector));
    }
  }
  return out;
}

/** The element around `el` on screen: its parent, the host of its shadow root, or the frame holding its document. */
export function composedParent(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const host = (el.getRootNode() as ShadowRoot).host;
  if (host) return host;
  try {
    return el.ownerDocument.defaultView?.frameElement ?? null;
  } catch {
    return null;
  }
}
