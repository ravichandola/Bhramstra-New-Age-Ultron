import { MAX_GESTURE_MS, MAX_GESTURE_POINTS, type GesturePoint } from './types';

/** A pointer position in client pixels and the milliseconds since the press. */
export interface RawPoint {
  x: number;
  y: number;
  t: number;
}

export interface BoxRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Above this many raw points the buffer drops every second one (see `thinRaw`). */
export const MAX_RAW_POINTS = 4000;
export const SIMPLIFY_TOLERANCE = 0.004;

const round3 = (v: number) => Math.round(v * 1000) / 1000;
const unit = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, round3(v))) : 0.5);

/** Pixels to fractions of the box, clamped to 0..1; the middle for a box with no size. `t` stays monotonic and capped. */
export function toFractions(points: readonly RawPoint[], rect: BoxRect): GesturePoint[] {
  const sized = rect.width > 0 && rect.height > 0;
  let lastT = 0;
  return points.map((p) => {
    const t = Math.min(MAX_GESTURE_MS, Math.max(lastT, Number.isFinite(p.t) ? Math.round(p.t) : lastT));
    lastT = t;
    return [sized ? unit((p.x - rect.left) / rect.width) : 0.5, sized ? unit((p.y - rect.top) / rect.height) : 0.5, t];
  });
}

/** Halve a buffer that grew past the cap, keeping the first and the last point. */
export function thinRaw<T>(points: T[]): T[] {
  if (points.length <= MAX_RAW_POINTS) return points;
  const kept = points.filter((_, i) => i % 2 === 0);
  if (points.length % 2 === 0) kept.push(points[points.length - 1]!);
  return kept;
}

function distanceToSegment(p: GesturePoint, a: GesturePoint, b: GesturePoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const k = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + k * dx), p[1] - (a[1] + k * dy));
}

/** Ramer-Douglas-Peucker without recursion, so 10k points cannot overflow the stack. */
function douglasPeucker(points: GesturePoint[], tolerance: number): GesturePoint[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    let worst = -1;
    let worstAt = from;
    for (let i = from + 1; i < to; i += 1) {
      const d = distanceToSegment(points[i]!, points[from]!, points[to]!);
      if (d > worst) {
        worst = d;
        worstAt = i;
      }
    }
    if (worst > tolerance) {
      keep[worstAt] = 1;
      stack.push([from, worstAt], [worstAt, to]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/**
 * The path a replay follows: simplified, then evenly thinned to at most `max` points. The first and last point
 * are always kept. About 1.2 KB at the limit.
 */
export function simplifyPath(points: readonly GesturePoint[], tolerance = SIMPLIFY_TOLERANCE, max = MAX_GESTURE_POINTS): GesturePoint[] {
  const simple = douglasPeucker(points as GesturePoint[], tolerance);
  if (simple.length <= max) return simple;
  const out: GesturePoint[] = [];
  for (let i = 0; i < max; i += 1) out.push(simple[Math.round((i * (simple.length - 1)) / (max - 1))]!);
  return out;
}

/** Straight-line distance between the first and last point, as a fraction of the box. */
export const pathSpan = (path: readonly GesturePoint[]): number =>
  path.length < 2 ? 0 : Math.hypot(path[path.length - 1]![0] - path[0]![0], path[path.length - 1]![1] - path[0]![1]);
