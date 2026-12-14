import type { SharedTestCaseStep } from '../../domain/testCase';
import type { BranchNode, BranchRef, Place } from '../../shared-kernel/testCases';

export const NODE_W = 220;
export const NODE_H = 88;
/** Space between two nodes, where the connector and its "+" sit. */
const GAP = 80;
const LANE_GAP = 48;
const PILL_W = 72;
export const PAD = 32;

export interface FlowEdge { key: string; d: string }
export interface FlowAdd { key: string; x: number; y: number; place: Place; label: string }
export interface FlowBox { step: SharedTestCaseStep; ref: BranchRef | null; x: number; y: number }
export interface FlowMark { key: string; kind: 'yes' | 'no' | 'merge' | 'start' | 'end'; x: number; y: number }

type Point = { x: number; y: number };

export interface FlowLayout {
  boxes: FlowBox[];
  edges: FlowEdge[];
  adds: FlowAdd[];
  marks: FlowMark[];
  /** The area everything covers. Boxes dragged left or up can make the minimum negative. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Room a path needs: its width, and how far it reaches above and below its own centre line. */
interface Size { width: number; up: number; down: number }

function measure(nodes: BranchNode[]): Size {
  let width = 0;
  let up = NODE_H / 2;
  let down = NODE_H / 2;
  for (const node of nodes) {
    width += GAP + NODE_W;
    if (!node.step.decision) continue;
    const yes = measure(node.then);
    const no = measure(node.else);
    width += Math.max(yes.width, no.width) + 2 * GAP;
    up = Math.max(up, LANE_GAP / 2 + yes.up + yes.down);
    down = Math.max(down, LANE_GAP / 2 + no.up + no.down);
  }
  return { width, up, down };
}

const curve = (a: Point, b: Point) => {
  const bend = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `C ${a.x + bend} ${a.y} ${b.x - bend} ${b.y} ${b.x} ${b.y}`;
};
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const overlaps = (a: Point, b: Point) => Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H;

/**
 * Places the test left to right, "yes" above and "no" below. Each side gets exactly the height its own content
 * needs, so however deep the conditions go, nothing overlaps.
 *
 * With `free`, a box stays where it was dragged (its `position`, or `moved` while it is being dragged) and the
 * connectors follow. A box without one is put next to the box before it.
 */
export function layoutFlow(
  tree: BranchNode[],
  numberOf: Map<string, number>,
  { free = false, moved }: { free?: boolean; moved?: { id: string } & Point } = {},
): FlowLayout {
  const out: Pick<FlowLayout, 'boxes' | 'edges' | 'adds' | 'marks'> = { boxes: [], edges: [], adds: [], marks: [] };
  const size = measure(tree);
  const top = PAD + size.up;

  /** Where boxes were put by hand, so that a new one is not placed on top of them. */
  const taken: Point[] = [];
  const collect = (nodes: BranchNode[]) => {
    for (const node of nodes) {
      const { position } = node.step as SharedTestCaseStep;
      if (free && position) taken.push(position);
      collect(node.then);
      collect(node.else);
    }
  };
  collect(tree);

  const startAt = (to: Point) => {
    const from = { x: to.x - GAP, y: to.y };
    out.marks.push({ key: 'start', kind: 'start', x: from.x - PILL_W, y: from.y });
    return from;
  };

  /**
   * Draws one path. `from` is the point it leaves (none for the start of the test), `autoX` and `y` are where
   * the automatic arrangement would be, and `shift` is how far the box before was moved away from that.
   */
  const walk = (nodes: BranchNode[], ref: BranchRef | null, from: Point | null, autoX: number, y: number, shift: Point) => {
    let at = from;
    let x = autoX;
    let moveBy = shift;
    let first: Point | null = null;
    for (const node of nodes) {
      const step = node.step as SharedTestCaseStep;
      const i = numberOf.get(step.id)!;
      const auto = { x: x + GAP, y: y - NODE_H / 2 };
      let place = auto;
      if (free) {
        const own = moved?.id === step.id ? moved : step.position;
        if (own) place = { x: own.x, y: own.y };
        else {
          place = { x: auto.x + moveBy.x, y: auto.y + moveBy.y };
          while (taken.some((t) => overlaps(t, place))) place = { x: place.x, y: place.y + NODE_H + 16 };
          taken.push(place);
        }
      }
      moveBy = { x: place.x - auto.x, y: place.y - auto.y };
      const to = { x: place.x, y: place.y + NODE_H / 2 };
      at ??= startAt(to);
      first ??= to;
      out.edges.push({ key: `to-${step.id}`, d: `M ${at.x} ${at.y} ${curve(at, to)}` });
      out.adds.push({ key: `before-${i}`, ...middle(at, to), place: { ref, beforeId: step.id }, label: `Insert before step ${i + 1}` });
      out.boxes.push({ step, ref, ...place });
      at = { x: place.x + NODE_W, y: to.y };
      x = auto.x + NODE_W;
      if (!step.decision) continue;

      const yes = measure(node.then);
      const no = measure(node.else);
      const autoMerge = x + Math.max(yes.width, no.width) + 2 * GAP;
      const ends = (['then', 'else'] as const).map((side) => {
        const lane = side === 'then' ? yes : no;
        const sign = side === 'then' ? -1 : 1;
        const laneY = y + sign * (LANE_GAP / 2 + (side === 'then' ? lane.down : lane.up));
        const inner = { decisionId: step.id, path: side };
        const empty = node[side].length === 0;
        let end: Point;
        let entry: Point;
        if (empty) {
          end = entry = free
            ? { x: at!.x + GAP, y: at!.y + sign * (LANE_GAP / 2 + NODE_H / 2) }
            : { x: x + GAP, y: laneY };
          out.edges.push({ key: `out-${step.id}-${side}`, d: `M ${at!.x} ${at!.y} ${curve(at!, end)}` });
        } else {
          const walked = walk(node[side], inner, at, x, laneY, moveBy);
          end = walked.end!;
          entry = walked.first!;
        }
        out.marks.push({ key: `${side}-${step.id}`, kind: side === 'then' ? 'yes' : 'no', x: entry.x - 6, y: entry.y - 14 });
        return { side, inner, end, empty };
      });

      const merge = free
        ? { x: Math.max(at.x, ...ends.map((e) => e.end.x)) + GAP, y: (ends[0]!.end.y + ends[1]!.end.y) / 2 }
        : { x: autoMerge, y };
      for (const { side, inner, end, empty } of ends) {
        const turn = free ? end : { x: merge.x - GAP, y: end.y };
        out.edges.push({ key: `join-${step.id}-${side}`, d: `M ${end.x} ${end.y} L ${turn.x} ${turn.y} ${curve(turn, merge)}` });
        const spot = empty ? end : free ? middle(end, merge) : { x: end.x + GAP / 2, y: end.y };
        out.adds.push({ key: `${step.id}-${side}`, ...spot, place: { ref: inner }, label: `Add to step ${i + 1} ${side === 'then' ? 'yes' : 'no'}` });
      }
      out.marks.push({ key: `merge-${step.id}`, kind: 'merge', ...merge });
      at = merge;
      x = autoMerge;
      moveBy = { x: merge.x - autoMerge, y: merge.y - y };
    }
    return { end: at, first };
  };

  const last = walk(tree, null, null, PAD + PILL_W, top, { x: 0, y: 0 }).end ?? startAt({ x: PAD + PILL_W + GAP, y: top });
  const end = { x: last.x + GAP * 1.5, y: last.y };
  out.edges.push({ key: 'to-end', d: `M ${last.x} ${last.y} ${curve(last, end)}` });
  out.adds.push({ key: 'main', ...middle(last, end), place: { ref: null }, label: 'Add to the main path' });
  out.marks.push({ key: 'end', kind: 'end', ...end });

  const xs = [...out.boxes.flatMap((b) => [b.x, b.x + NODE_W]), ...out.marks.flatMap((m) => [m.x, m.x + PILL_W]), ...out.adds.map((a) => a.x)];
  const ys = [...out.boxes.flatMap((b) => [b.y, b.y + NODE_H]), ...out.marks.map((m) => m.y), ...out.adds.map((a) => a.y)];
  return { ...out, minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}
