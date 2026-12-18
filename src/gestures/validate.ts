import { GESTURE_MODIFIERS, MAX_GESTURE_MS, MAX_GESTURE_POINTS, MAX_WHEEL_DELTA, type PointerGesture } from './types';

/**
 * Whether a value from a recording, a test case or a request is a gesture that is safe to replay. Fails closed:
 * anything unknown, out of range or not a finite number is refused. DOM-free, so the companion uses it too.
 */
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

function validBox(v: unknown): boolean {
  return isRecord(v) && num(v.width, 0.001, 100_000) && num(v.height, 0.001, 100_000);
}

function validModifiers(v: unknown): boolean {
  return v === undefined || (Array.isArray(v) && v.length <= GESTURE_MODIFIERS.length && v.every((m) => (GESTURE_MODIFIERS as readonly unknown[]).includes(m)));
}

export function validateGesture(value: unknown): value is PointerGesture {
  if (!isRecord(value) || !validBox(value.box) || !validModifiers(value.modifiers)) return false;
  if (value.type === 'wheel') {
    return Array.isArray(value.at) && value.at.length === 2 && num(value.at[0], 0, 1) && num(value.at[1], 0, 1) && num(value.deltaX, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA) && num(value.deltaY, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA);
  }
  if (value.type !== 'path') return false;
  const path = value.path;
  if (!Array.isArray(path) || path.length < 1 || path.length > MAX_GESTURE_POINTS) return false;
  let last = 0;
  for (const p of path) {
    if (!Array.isArray(p) || p.length !== 3 || !num(p[0], 0, 1) || !num(p[1], 0, 1) || !num(p[2], last, MAX_GESTURE_MS)) return false;
    last = p[2];
  }
  return (
    num(value.holdMs, 0, MAX_GESTURE_MS) &&
    num(value.durationMs, 0, MAX_GESTURE_MS) &&
    (value.anchor === undefined || value.anchor === 'scale' || value.anchor === 'pixels') &&
    (value.personal === undefined || typeof value.personal === 'boolean') &&
    (value.redacted === undefined || value.redacted === true)
  );
}
