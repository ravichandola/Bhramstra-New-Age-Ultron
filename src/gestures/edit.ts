import type { GesturePoint, PointerGesture } from './types';

export interface Fraction {
  x: number;
  y: number;
}

const unit = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, Math.round(v * 1000) / 1000)) : 0);

/**
 * Move where a gesture starts and ends. The points in between follow: each one moves by a share of the start's
 * and end's shift that grows along the path, so the shape bends rather than breaks. A wheel gesture moves its point.
 */
export function moveGestureEnds(gesture: PointerGesture, start: Fraction, end: Fraction): PointerGesture {
  if (gesture.type === 'wheel') return { ...gesture, at: [unit(start.x), unit(start.y)] };
  const { path } = gesture;
  if (path.length === 0) return gesture;
  const first = path[0]!;
  const last = path[path.length - 1]!;
  const dsx = unit(start.x) - first[0];
  const dsy = unit(start.y) - first[1];
  const dex = unit(end.x) - last[0];
  const dey = unit(end.y) - last[1];
  const n = path.length - 1;
  const moved = path.map((p, i): GesturePoint => {
    const k = n === 0 ? 0 : i / n;
    return [unit(p[0] + dsx + (dex - dsx) * k), unit(p[1] + dsy + (dey - dsy) * k), p[2]];
  });
  if (n === 0) moved[0] = [unit(start.x), unit(start.y), first[2]];
  else {
    moved[0] = [unit(start.x), unit(start.y), first[2]];
    moved[n] = [unit(end.x), unit(end.y), last[2]];
  }
  return { ...gesture, path: moved };
}

/** The neutral stroke a personal gesture becomes when shared: left to right across the middle, no timing. */
export function neutralStroke(gesture: PointerGesture): PointerGesture {
  if (gesture.type !== 'path') return gesture;
  const path: GesturePoint[] = Array.from({ length: 8 }, (_, i) => [Math.round((0.2 + (0.6 * i) / 7) * 1000) / 1000, 0.5, 0]);
  return { type: 'path', path, box: gesture.box, holdMs: 0, durationMs: 0, ...(gesture.modifiers ? { modifiers: gesture.modifiers } : {}), anchor: 'scale', personal: true, redacted: true };
}
