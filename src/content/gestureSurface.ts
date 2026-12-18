import type { GestureModifier } from '../gestures/types';
import { findElementLabel } from './stepFormatter';

/**
 * Which element a pointer gesture (a drag, a stroke, a press and hold, a zoom) belongs to, when the page draws
 * its own surface: a canvas, an SVG chart, an application region or anything that takes over touch input.
 */

/** Elements that drag libraries use as handles. A DOM drag handle is a drag-and-drop step, not a surface. */
export const DRAG_HANDLE =
  '[draggable="true"], [data-rbd-drag-handle-draggable-id], [data-rbd-draggable-id], [aria-roledescription], [data-dnd-kit], [data-sortable], [data-draggable], .drag-handle, .sortable-handle, [class*="draggable" i], [class*="sortable" i]';

/** An SVG inside one of these is an icon, not a chart. */
const ICON_HOST = 'button, a, label, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], input, select';
const MIN_SVG_PX = 24;

const outerSvg = (el: Element): SVGSVGElement | null => {
  let svg = el.closest('svg');
  for (let up = svg?.parentElement?.closest('svg'); up; up = svg?.parentElement?.closest('svg')) svg = up;
  return svg as SVGSVGElement | null;
};

const touchActionNone = (el: Element): boolean => {
  const style = getComputedStyle(el);
  return (style.getPropertyValue('touch-action') || (el as HTMLElement).style?.getPropertyValue('touch-action')) === 'none';
};

/** `targets` runs from the innermost element outwards (see `composedTargets`). */
export function gestureSurfaceFor(targets: readonly Element[]): Element | null {
  const canvas = targets.find((el) => el.localName === 'canvas');
  if (canvas) return canvas;
  for (const el of targets) {
    const svg = outerSvg(el);
    if (!svg || svg.closest(ICON_HOST)) continue;
    const box = svg.getBoundingClientRect();
    if (box.width >= MIN_SVG_PX && box.height >= MIN_SVG_PX) return svg;
  }
  const region = targets.find((el) => el.matches('[role="application"], [role="slider"]'));
  if (region) return region;
  const raw = targets[0];
  if (raw && !raw.closest('input, textarea, select, button, a')) {
    // The page's own handling of touch is what makes it a surface; a drag-library handle is not one.
    for (let el: Element | null = raw, i = 0; el && i < 5; el = el.parentElement, i += 1) {
      if (el.matches(DRAG_HANDLE) || el.closest(DRAG_HANDLE)) return null;
      if (touchActionNone(el)) return el;
    }
  }
  return null;
}

export type Modifiable = Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** The modifier keys held, with the same mapping as shortcut steps: Ctrl or Cmd alone is `ControlOrMeta`. */
export function modifiersOf(e: Modifiable): GestureModifier[] {
  return [
    ...(e.ctrlKey && e.metaKey ? (['Control', 'Meta'] as const) : e.ctrlKey || e.metaKey ? (['ControlOrMeta'] as const) : []),
    ...(e.altKey ? (['Alt'] as const) : []),
    ...(e.shiftKey ? (['Shift'] as const) : []),
  ];
}

const PERSONAL = /\b(signature|sign here|unterschrift|signatur|firma|initials)\b/i;
const NEARBY = 'label, legend, h1, h2, h3, h4, h5, h6, p, span, figcaption, caption, strong';

/** Whether the surface looks like a signature pad: its label, id, class or the words next to it say so. */
export function looksPersonal(el: Element): boolean {
  const own = [findElementLabel(el), el.getAttribute('aria-label'), el.getAttribute('title'), el.id, el.getAttribute('class'), el.getAttribute('name'), el.getAttribute('data-testid')];
  if (own.some((v) => v && PERSONAL.test(v.replace(/[_-]+/g, ' ')))) return true;
  const near: string[] = [];
  const before = el.previousElementSibling?.textContent;
  if (before) near.push(before.slice(0, 120));
  // Words around it count only in a small wrapper, so a page with several surfaces does not mark them all.
  const around = el.parentElement && el.parentElement.children.length <= 3 ? Array.from(el.parentElement.children) : [];
  for (const sibling of around) {
    if (sibling !== el && sibling.matches(NEARBY)) near.push((sibling.textContent ?? '').slice(0, 120));
  }
  return near.some((t) => PERSONAL.test(t));
}
