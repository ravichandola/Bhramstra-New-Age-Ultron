import { pathSpan } from './path';
import type { PointerGesture } from './types';

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** A press that stayed put at least this long reads as "press and hold". */
const HOLD_MS = 500;
const STILL_SPAN = 0.03;

/**
 * One plain line for what a gesture does, for step labels, the review panel and the Console.
 * `target` is the surface as it should read in the sentence, for example `"Sales chart"`.
 */
export function describeGesture(gesture: PointerGesture, target = 'the surface'): string {
  if (gesture.type === 'wheel') {
    if (Math.abs(gesture.deltaX) > Math.abs(gesture.deltaY)) return `Scroll ${gesture.deltaX < 0 ? 'left' : 'right'} on ${target}`;
    return `${gesture.deltaY < 0 ? 'Zoom in' : 'Zoom out'} on ${target}`;
  }
  const { path } = gesture;
  const start = path[0];
  const end = path[path.length - 1];
  if (!start || !end) return `Drag on ${target}`;
  if (pathSpan(path) < STILL_SPAN && gesture.holdMs >= HOLD_MS) return `Press and hold on ${target}`;
  // A bent line, or a personal one such as a signature, is drawn; a straight one is dragged.
  if (gesture.personal || path.length > 2) return `Draw on ${target}`;
  return `Drag on ${target} from ${pct(start[0])}, ${pct(start[1])} to ${pct(end[0])}, ${pct(end[1])}`;
}
