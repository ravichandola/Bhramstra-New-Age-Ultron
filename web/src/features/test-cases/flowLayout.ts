import type { SharedTestCaseStep } from '../../domain/testCase';
import type { BranchNode, BranchRef, Place } from '../../shared-kernel/testCases';

export const NODE_W = 220;
export const NODE_H = 88;
/** Space between two nodes, where the connector and its "+" sit. */
const GAP = 80;
const LANE_GAP = 48;
const PILL_W = 72;
const PAD = 32;

export interface FlowEdge { key: string; d: string }
export interface FlowAdd { key: string; x: number; y: number; place: Place; label: string }
export interface FlowBox { step: SharedTestCaseStep; ref: BranchRef | null; x: number; y: number }
export interface FlowMark { key: string; kind: 'yes' | 'no' | 'merge' | 'start' | 'end'; x: number; y: number }

export interface FlowLayout {
  width: number;
  height: number;
  boxes: FlowBox[];
  edges: FlowEdge[];
  adds: FlowAdd[];
  marks: FlowMark[];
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

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const mid = (x1 + x2) / 2;
  return `C ${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
};

/**
 * Places the test left to right, "yes" above and "no" below. Each side gets exactly the height its own content
 * needs, so however deep the conditions go, nothing overlaps.
 */
export function layoutFlow(tree: BranchNode[], numberOf: Map<string, number>): FlowLayout {
  const out: Omit<FlowLayout, 'width' | 'height'> = { boxes: [], edges: [], adds: [], marks: [] };
  const size = measure(tree);

  /** Draws one path from the point it leaves, and returns where it ends. */
  const walk = (nodes: BranchNode[], ref: BranchRef | null, from: { x: number; y: number }, y: number): number => {
    let { x } = from;
    let fromY = from.y;
    for (const node of nodes) {
      const step = node.step as SharedTestCaseStep;
      const i = numberOf.get(step.id)!;
      const left = x + GAP;
      out.edges.push({ key: `to-${step.id}`, d: `M ${x} ${fromY} ${curve(x, fromY, left, y)}` });
      out.adds.push({ key: `before-${i}`, x: x + GAP / 2, y: (fromY + y) / 2, place: { ref, beforeId: step.id }, label: `Insert before step ${i + 1}` });
      out.boxes.push({ step, ref, x: left, y: y - NODE_H / 2 });
      x = left + NODE_W;
      fromY = y;
      if (!step.decision) continue;

      const yes = measure(node.then);
      const no = measure(node.else);
      const merge = x + Math.max(yes.width, no.width) + 2 * GAP;
      for (const side of ['then', 'else'] as const) {
        const lane = side === 'then' ? yes : no;
        const laneY = side === 'then' ? y - LANE_GAP / 2 - lane.down : y + LANE_GAP / 2 + lane.up;
        const inner = { decisionId: step.id, path: side };
        let end = walk(node[side], inner, { x, y }, laneY);
        const empty = node[side].length === 0;
        if (empty) {
          out.edges.push({ key: `out-${step.id}-${side}`, d: `M ${x} ${y} ${curve(x, y, x + GAP, laneY)}` });
          end = x + GAP;
        }
        out.edges.push({ key: `join-${step.id}-${side}`, d: `M ${end} ${laneY} L ${merge - GAP} ${laneY} ${curve(merge - GAP, laneY, merge, y)}` });
        out.adds.push({
          key: `${step.id}-${side}`,
          x: empty ? end : end + GAP / 2,
          y: laneY,
          place: { ref: inner },
          label: `Add to step ${i + 1} ${side === 'then' ? 'yes' : 'no'}`,
        });
        out.marks.push({ key: `${side}-${step.id}`, kind: side === 'then' ? 'yes' : 'no', x: x + GAP - 6, y: laneY - 14 });
      }
      out.marks.push({ key: `merge-${step.id}`, kind: 'merge', x: merge, y });
      x = merge;
    }
    return x;
  };

  const y = PAD + size.up;
  const start = PAD + PILL_W;
  out.marks.push({ key: 'start', kind: 'start', x: PAD, y });
  const last = walk(tree, null, { x: start, y }, y);
  const end = last + GAP * 1.5;
  out.edges.push({ key: 'to-end', d: `M ${last} ${y} L ${end} ${y}` });
  out.adds.push({ key: 'main', x: last + GAP * 0.75, y, place: { ref: null }, label: 'Add to the main path' });
  out.marks.push({ key: 'end', kind: 'end', x: end, y });

  return { ...out, width: end + PILL_W + PAD, height: y + size.down + PAD + 40 };
}
