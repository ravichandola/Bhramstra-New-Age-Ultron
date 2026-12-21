import { buildTree, type FolderNode, type SavedTree } from '../savedRequests';
import type { ImportPlan } from './types';

function findFolderByPath(roots: FolderNode[], path: string[]): FolderNode | null {
  let nodes = roots;
  let current: FolderNode | null = null;
  for (const segment of path) {
    const key = segment.trim().toLowerCase();
    const match = nodes.find((node) => node.name.trim().toLowerCase() === key);
    if (!match) return null;
    current = match;
    nodes = match.folders;
  }
  return current;
}

/**
 * Reconciles an ImportPlan against the workspace's existing folders/requests (WB-IMP-04).
 * Matching requests under the target collection default to `skip` so re-importing never duplicates or overwrites edits.
 */
export function reconcileImportPlan(plan: ImportPlan, tree: SavedTree | null, targetCollectionName: string): ImportPlan {
  if (!tree || !targetCollectionName.trim()) return plan;
  const roots = buildTree(tree);
  const collection = findFolderByPath(roots, [targetCollectionName]);
  if (!collection) return plan;

  return {
    ...plan,
    items: plan.items.map((item) => {
      const folder = item.folderPath.length === 0 ? collection : findFolderByPath(collection.folders, item.folderPath);
      if (!folder) return { ...item, action: 'add', existingRequestId: undefined };
      const match = folder.requests.find(
        (req) => req.method.toUpperCase() === item.method.toUpperCase() && req.name.trim().toLowerCase() === item.name.trim().toLowerCase(),
      );
      if (!match) return { ...item, action: 'add', existingRequestId: undefined };
      return { ...item, action: 'skip', existingRequestId: match.id };
    }),
  };
}
