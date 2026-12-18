import type { ShadowRootOf } from './engine';

/** Open or closed shadow root of an element, through `chrome.dom` in the extension; open roots only elsewhere. */
export const domShadowRootOf: ShadowRootOf = (el) =>
  (el instanceof HTMLElement && typeof chrome !== 'undefined' ? chrome.dom?.openOrClosedShadowRoot?.(el) : null) ?? el.shadowRoot;
