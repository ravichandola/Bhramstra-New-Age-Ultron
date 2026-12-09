import {
  findAxViolations,
  type AxNodeSummary,
  type AxObservations,
} from '../checks/axEvaluator';
import { trySend, type CdpTransport } from './transport';

interface RawAxNode {
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  backendDOMNodeId?: number;
  properties?: Array<{ name?: string; value?: { value?: unknown } }>;
}

const MAX_AX_NODES = 5000;
const MAX_DESCRIBED = 10;
const AX_TIMEOUT_MS = 3000;

function summarize(raw: RawAxNode[]): AxNodeSummary[] {
  const out: AxNodeSummary[] = [];
  for (const n of raw) {
    if (n.ignored) continue;
    const role = typeof n.role?.value === 'string' ? n.role.value : '';
    if (!role) continue;
    const level = n.properties?.find((p) => p.name === 'level')?.value?.value;
    out.push({
      role,
      name: typeof n.name?.value === 'string' ? n.name.value : '',
      backendNodeId: n.backendDOMNodeId,
      headingLevel: typeof level === 'number' ? level : undefined,
    });
  }
  return out;
}

/** `tag#id`, `tag[data-testid="x"]` or `tag.firstClass`: enough to find an element, nothing page-private. */
export function describeElement(
  nodeName: string,
  attributes: string[] | undefined
): string {
  const tag = nodeName.toLowerCase();
  const attrs = new Map<string, string>();
  for (let i = 0; i + 1 < (attributes?.length ?? 0); i += 2) {
    attrs.set(attributes![i]!, attributes![i + 1]!);
  }
  const id = attrs.get('id');
  if (id) return `${tag}#${id}`;
  const testId = attrs.get('data-testid');
  if (testId) return `${tag}[data-testid="${testId}"]`;
  const firstClass = attrs.get('class')?.trim().split(/\s+/)[0];
  return firstClass ? `${tag}.${firstClass}` : tag;
}

async function describeNode(transport: CdpTransport, backendNodeId: number): Promise<string | undefined> {
  try {
    const res = await transport.send<{ node?: { nodeName?: string; attributes?: string[] } }>(
      'DOM.describeNode',
      { backendNodeId }
    );
    return res.node?.nodeName ? describeElement(res.node.nodeName, res.node.attributes) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads the main frame's accessibility tree, applies the pure rules, and resolves a short
 * selector for the first few offending elements. Returns undefined if the domain is
 * unavailable or slow, so the caller reports a coverage gap rather than a clean pass.
 */
export async function collectAxObservations(
  transport: CdpTransport
): Promise<AxObservations | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await trySend(transport, 'DOM.enable');
    const tree = await Promise.race([
      transport.send<{ nodes?: RawAxNode[] }>('Accessibility.getFullAXTree'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('ax timeout')), AX_TIMEOUT_MS);
      }),
    ]);
    const all = summarize(tree.nodes ?? []);
    const truncated = all.length > MAX_AX_NODES;
    const nodes = truncated ? all.slice(0, MAX_AX_NODES) : all;
    const violations = findAxViolations(nodes);

    const described = new Map<number, string>();
    for (const v of violations) {
      if (described.size >= MAX_DESCRIBED) break;
      if (v.backendNodeId !== undefined && !described.has(v.backendNodeId)) {
        const label = await describeNode(transport, v.backendNodeId);
        if (label) described.set(v.backendNodeId, label);
      }
    }
    return {
      nodeCount: nodes.length,
      truncated,
      violations: violations.map((v) => ({
        ...v,
        target:
          (v.backendNodeId !== undefined ? described.get(v.backendNodeId) : undefined) ?? v.role,
      })),
    };
  } catch {
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
