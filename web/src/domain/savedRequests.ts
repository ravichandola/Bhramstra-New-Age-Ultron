import type { SavedRequestContent } from '@bhramastra/api-contracts';

export interface SavedFolder {
  id: string;
  /** Null for a collection. */
  parentId: string | null;
  name: string;
}

export interface SavedRequestSummary {
  id: string;
  folderId: string;
  name: string;
  method: string;
  /** The head revision. */
  revision: number;
  updatedAt: string;
  updatedByName: string | null;
}

export interface SavedTree {
  folders: SavedFolder[];
  requests: SavedRequestSummary[];
}

/** A request opened at one revision. `content` is null when this Console cannot read what was saved. */
export interface OpenedRequest {
  id: string;
  name: string;
  folderId: string;
  revision: number;
  headRevision: number;
  contentHash: string;
  createdAt: string;
  createdByName: string | null;
  content: SavedRequestContent | null;
}

export interface RevisionSummary {
  revision: number;
  contentHash: string;
  bytes: number;
  createdAt: string;
  createdByName: string | null;
}

export type SaveOutcome =
  | { status: 'saved' | 'unchanged'; request: OpenedRequest }
  /** Someone saved first. `head` is their version. */
  | { status: 'conflict'; head: OpenedRequest };

export interface FolderNode extends SavedFolder {
  /** 1 for a collection. */
  depth: number;
  folders: FolderNode[];
  requests: SavedRequestSummary[];
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name);

/** Nests folders and requests, sorted by name. Anything whose folder is missing is left out. */
export function buildTree(tree: SavedTree): FolderNode[] {
  const nodes = new Map<string, FolderNode>(tree.folders.map((f) => [f.id, { ...f, depth: 1, folders: [], requests: [] }]));
  const roots: FolderNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId === null ? undefined : nodes.get(node.parentId);
    if (node.parentId === null) roots.push(node);
    else if (parent) parent.folders.push(node);
  }
  const setDepth = (list: FolderNode[], depth: number) => list.forEach((n) => { n.depth = depth; setDepth(n.folders, depth + 1); });
  setDepth(roots, 1);
  for (const request of tree.requests) nodes.get(request.folderId)?.requests.push(request);
  for (const node of nodes.values()) {
    node.folders.sort(byName);
    node.requests.sort(byName);
  }
  return roots.sort(byName);
}

export interface FolderOption {
  id: string;
  /** For example "Shop / Orders". */
  path: string;
  depth: number;
}

/** Every folder as a flat list for a picker, in tree order. */
export function folderOptions(tree: SavedTree): FolderOption[] {
  const out: FolderOption[] = [];
  const walk = (nodes: FolderNode[], prefix: string, depth: number) => {
    for (const node of nodes) {
      const path = prefix ? `${prefix} / ${node.name}` : node.name;
      out.push({ id: node.id, path, depth });
      walk(node.folders, path, depth + 1);
    }
  };
  walk(buildTree(tree), '', 1);
  return out;
}

/** "Name copy", then "Name copy 2" and so on, skipping names already in use. */
export function copyName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  const base = `${name} copy`;
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
  }
}

/** The number of requests in a folder and everything inside it. */
export function requestCount(node: FolderNode): number {
  return node.requests.length + node.folders.reduce((sum, child) => sum + requestCount(child), 0);
}

/** Whether a request is in this folder or any folder inside it. */
export function containsRequest(node: FolderNode, requestId: string): boolean {
  return node.requests.some((r) => r.id === requestId) || node.folders.some((child) => containsRequest(child, requestId));
}
