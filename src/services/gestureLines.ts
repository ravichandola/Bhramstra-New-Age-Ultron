import { validateGesture } from '../gestures/validate';
import type { PathGesture, PointerGesture, WheelGesture } from '../gestures/types';

/**
 * The Playwright code for canvas gestures: helpers written into the spec once, and the call for one step.
 * Only whitelisted, validated numbers and names are copied from a recording into the spec.
 */

/** A recorded gesture that is safe to replay, or null: a malformed one falls back to a click at the end point. */
export const replayableGesture = (value: unknown): PointerGesture | null => (validateGesture(value) ? value : null);

const WAIT_STABLE = `
  // Wait until the surface stops moving or resizing (two reads 100 ms apart), then two animation frames.
  const settle = async (target: Locator) => {
    const page = target.page();
    await target.scrollIntoViewIfNeeded();
    let box = await target.boundingBox();
    for (let i = 0; i < 20; i += 1) {
      await page.waitForTimeout(100);
      const again = await target.boundingBox();
      const same = !!box && !!again && box.x === again.x && box.y === again.y && box.width === again.width && box.height === again.height;
      box = again;
      if (same) break;
    }
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    if (!box) throw new Error('Gesture: the surface is not visible');
    return box;
  };`;

const GESTURE_HELPER = `
// Canvas and chart gestures: a trusted mouse press, a path and a release, at the recorded pace.
const replayGesture = async (target: Locator, g: { path: number[][]; box: { width: number; height: number }; holdMs: number; durationMs: number; modifiers?: string[]; anchor?: string }) => {
  const page = target.page();
  const box = await settle(target);
  const view = page.viewportSize();
  const pts = g.path.map((p) => (g.anchor === 'pixels' ? { x: box.x + p[0]! * g.box.width, y: box.y + p[1]! * g.box.height } : { x: box.x + p[0]! * box.width, y: box.y + p[1]! * box.height }));
  if (view && pts.some((p) => p.x < 0 || p.y < 0 || p.x > view.width || p.y > view.height)) throw new Error('Gesture point is outside the window; make the window larger');
  const hold = g.holdMs >= 200 ? Math.min(g.holdMs, 2000) : 0;
  const total = Math.max(1, (g.path[g.path.length - 1]?.[2] ?? 0) - hold);
  const squeeze = total > 3000 ? 3000 / total : 1;
  const mods = g.modifiers ?? [];
  let down = false;
  try {
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.move(pts[0]!.x, pts[0]!.y);
    await page.mouse.down();
    down = true;
    if (hold) await page.waitForTimeout(hold);
    for (let i = 1; i < pts.length; i += 1) {
      const real = Math.max(0, g.path[i]![2]! - g.path[i - 1]![2]!);
      // The last segment keeps its real timing (up to 300 ms): maps with inertia react to the release speed.
      await page.waitForTimeout(i === pts.length - 1 ? Math.min(real, 300) : Math.min(real * squeeze, 3000));
      const dist = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
      await page.mouse.move(pts[i]!.x, pts[i]!.y, { steps: Math.max(1, Math.min(30, Math.round(dist / 10))) });
    }
    await page.mouse.up();
    down = false;
  } finally {
    if (down) await page.mouse.up().catch(() => {});
    for (const m of [...mods].reverse()) await page.keyboard.up(m).catch(() => {});
  }
};
`;

const WHEEL_HELPER = `
// Zoom or scroll on a map or chart: the pointer goes to the recorded point, then the wheel turns in chunks of 100 px.
const replayWheel = async (target: Locator, g: { at: number[]; deltaX: number; deltaY: number; modifiers?: string[] }) => {
  const page = target.page();
  const box = await settle(target);
  const x = box.x + g.at[0]! * box.width;
  const y = box.y + g.at[1]! * box.height;
  const view = page.viewportSize();
  if (view && (x < 0 || y < 0 || x > view.width || y > view.height)) throw new Error('Gesture point is outside the window; make the window larger');
  const mods = g.modifiers ?? [];
  try {
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.move(x, y);
    let dx = g.deltaX;
    let dy = g.deltaY;
    for (let i = 0; i < 200 && (dx !== 0 || dy !== 0); i += 1) {
      const sx = Math.sign(dx) * Math.min(100, Math.abs(dx));
      const sy = Math.sign(dy) * Math.min(100, Math.abs(dy));
      await page.mouse.wheel(sx, sy);
      dx -= sx;
      dy -= sy;
      await page.waitForTimeout(16);
    }
  } finally {
    for (const m of [...mods].reverse()) await page.keyboard.up(m).catch(() => {});
  }
};
`;

/** The helper lines a spec needs for these gestures; each helper appears once. */
export function gestureHelperLines(gestures: readonly PointerGesture[]): string[] {
  if (gestures.length === 0) return [];
  const lines = [WAIT_STABLE.replace(/^\n/, '').replace(/^ {2}/gm, '')];
  if (gestures.some((g) => g.type === 'path')) lines.push(GESTURE_HELPER.trim());
  if (gestures.some((g) => g.type === 'wheel')) lines.push(WHEEL_HELPER.trim());
  return [...lines.join('\n\n').split('\n'), ''];
}

const n = (v: number) => JSON.stringify(Number.isFinite(v) ? v : 0);
const mods = (m: string[] | undefined) => (m && m.length ? `, modifiers: ${JSON.stringify(m)}` : '');

/** The expression that replays one gesture on the locator expression `loc`. Only whitelisted fields are written. */
export function gestureCall(loc: string, g: PointerGesture): string {
  if (g.type === 'wheel') return `replayWheel(${loc}, { at: [${n(g.at[0])}, ${n(g.at[1])}], deltaX: ${n(g.deltaX)}, deltaY: ${n(g.deltaY)}${mods(g.modifiers)} })`;
  const p: PathGesture = g;
  const path = `[${p.path.map((pt) => `[${n(pt[0])}, ${n(pt[1])}, ${n(pt[2])}]`).join(', ')}]`;
  return `replayGesture(${loc}, { path: ${path}, box: { width: ${n(p.box.width)}, height: ${n(p.box.height)} }, holdMs: ${n(p.holdMs)}, durationMs: ${n(p.durationMs)}${mods(p.modifiers)}${p.anchor === 'pixels' ? ", anchor: 'pixels'" : ''} })`;
}

export type { WheelGesture };
