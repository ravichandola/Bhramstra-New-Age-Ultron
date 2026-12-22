/**
 * A small JSONPath for assertions: `$`, `.name`, `['name']`, `[0]`, `[-1]`, `[*]`, `.*` and `..name`.
 * No filters and no scripts, so a path can never run code.
 */
type Segment =
  | { kind: 'key'; name: string }
  | { kind: 'index'; index: number }
  | { kind: 'wildcard' }
  | { kind: 'descend'; name: string };

export type PathParse = { ok: true; segments: Segment[] } | { ok: false; reason: string };
export type PathResult = { ok: true; values: unknown[] } | { ok: false; reason: string };

const MAX_RESULTS = 1000;
const MAX_NODES = 100_000;

export function parseJsonPath(path: string): PathParse {
  if (!path.startsWith('$')) return { ok: false, reason: 'A JSON path starts with $.' };
  const segments: Segment[] = [];
  let i = 1;
  while (i < path.length) {
    const ch = path[i];
    if (ch === '.' && path[i + 1] === '.') {
      const match = /^[A-Za-z_][\w-]*/.exec(path.slice(i + 2));
      if (!match) return { ok: false, reason: 'After .. a name is expected.' };
      segments.push({ kind: 'descend', name: match[0] });
      i += 2 + match[0].length;
    } else if (ch === '.') {
      if (path[i + 1] === '*') { segments.push({ kind: 'wildcard' }); i += 2; continue; }
      const match = /^[A-Za-z_][\w-]*/.exec(path.slice(i + 1));
      if (!match) return { ok: false, reason: 'After . a name is expected.' };
      segments.push({ kind: 'key', name: match[0] });
      i += 1 + match[0].length;
    } else if (ch === '[') {
      const end = path.indexOf(']', i);
      if (end < 0) return { ok: false, reason: 'A [ has no closing ].' };
      const inner = path.slice(i + 1, end);
      if (inner === '*') segments.push({ kind: 'wildcard' });
      else if (/^-?\d{1,9}$/.test(inner)) segments.push({ kind: 'index', index: Number(inner) });
      else {
        const quoted = /^'([^'\\]*)'$|^"([^"\\]*)"$/.exec(inner);
        if (!quoted) return { ok: false, reason: 'Filters and expressions are not supported.' };
        segments.push({ kind: 'key', name: quoted[1] ?? quoted[2] ?? '' });
      }
      i = end + 1;
    } else {
      return { ok: false, reason: `Unexpected character "${ch}" in the JSON path.` };
    }
  }
  return { ok: true, segments };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function queryJsonPath(root: unknown, path: string): PathResult {
  const parsed = parseJsonPath(path);
  if (!parsed.ok) return parsed;
  let nodes: unknown[] = [root];
  let visited = 0;
  for (const segment of parsed.segments) {
    const next: unknown[] = [];
    for (const node of nodes) {
      if (++visited > MAX_NODES) return { ok: false, reason: 'The document is too large to search.' };
      if (segment.kind === 'key') {
        if (isObject(node) && Object.hasOwn(node, segment.name)) next.push(node[segment.name]);
      } else if (segment.kind === 'index') {
        if (Array.isArray(node)) {
          const at = segment.index < 0 ? node.length + segment.index : segment.index;
          if (at >= 0 && at < node.length) next.push(node[at]);
        }
      } else if (segment.kind === 'wildcard') {
        if (Array.isArray(node)) for (const item of node) next.push(item);
        else if (isObject(node)) for (const item of Object.values(node)) next.push(item);
      } else {
        const stack: unknown[] = [node];
        while (stack.length > 0) {
          const current = stack.pop();
          if (++visited > MAX_NODES) return { ok: false, reason: 'The document is too large to search.' };
          // Children go on the stack in reverse so they come off in document order.
          if (Array.isArray(current)) {
            for (let k = current.length - 1; k >= 0; k -= 1) stack.push(current[k]);
          } else if (isObject(current)) {
            if (Object.hasOwn(current, segment.name)) next.push(current[segment.name]);
            const values = Object.values(current);
            for (let k = values.length - 1; k >= 0; k -= 1) stack.push(values[k]);
          }
        }
      }
      if (next.length > MAX_RESULTS) return { ok: false, reason: 'The path matches too many values.' };
    }
    nodes = next;
  }
  return { ok: true, values: nodes };
}
