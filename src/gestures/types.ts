/**
 * A pointer gesture on a canvas, an SVG chart or another pointer surface (see docs/recorder-capture-and-replay.md).
 * It travels on a `click` action as `gesture`; the action's `position` is its end point, so code that does not know
 * about gestures still replays a click at the release point. DOM-free.
 */

/** Fractions of the surface's box (0..1, three decimals) and milliseconds since the press. */
export type GesturePoint = [x: number, y: number, t: number];

export const GESTURE_MODIFIERS = ['Alt', 'Shift', 'ControlOrMeta', 'Control', 'Meta'] as const;
export type GestureModifier = (typeof GESTURE_MODIFIERS)[number];

export interface GestureBox {
  width: number;
  height: number;
}

export interface PathGesture {
  type: 'path';
  path: GesturePoint[];
  /** The surface's size in CSS pixels when it was recorded; used by the `pixels` anchor. */
  box: GestureBox;
  /** How long the pointer stayed down before it first moved. */
  holdMs: number;
  durationMs: number;
  modifiers?: GestureModifier[];
  /** `scale` (default): points follow the surface's size. `pixels`: points are the recorded pixel offsets. */
  anchor?: 'scale' | 'pixels';
  /** A signature or similar: it is replaced by a neutral stroke when the recording is shared. */
  personal?: boolean;
  redacted?: true;
}

export interface WheelGesture {
  type: 'wheel';
  at: [x: number, y: number];
  deltaX: number;
  deltaY: number;
  box: GestureBox;
  modifiers?: GestureModifier[];
}

export type PointerGesture = PathGesture | WheelGesture;

export const MAX_GESTURE_POINTS = 64;
export const MAX_GESTURE_MS = 60_000;
export const MAX_WHEEL_DELTA = 10_000;
