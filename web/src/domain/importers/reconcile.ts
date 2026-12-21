import { buildTree, type FolderNode, type SavedTree } from '../savedRequests';
import type { ImportedRequestItem, ImportPlan } from './types';

const normalizedName = (name: string) => name.trim().toLowerCase();
const matchKey = (item: ImportedRequestItem, name: string) =>
  JSON.stringify([item.folderPath.map(normalizedName), item.method.toUpperCase(), normalizedName(name)]);

function findFolderByPath(roots: FolderNode[], path: string[]): FolderNode | null {
  let nodes = roots;
  let current: FolderNode | null = null;
  for (const segment of path) {
    const key = normalizedName(segment);
    const match = nodes.find((node) => normalizedName(node.name) === key);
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

  const canonicalKeys = new Set(plan.items.map((item) => matchKey(item, item.name)));
  const legacyCounts = new Map<string, number>();
  for (const item of plan.items) {
    if (!item.legacyName) continue;
    const key = matchKey(item, item.legacyName);
    legacyCounts.set(key, (legacyCounts.get(key) ?? 0) + 1);
  }

  return {
    ...plan,
    items: plan.items.map((item) => {
      const folder = item.folderPath.length === 0 ? collection : findFolderByPath(collection.folders, item.folderPath);
      if (!folder) return { ...item, action: 'add', existingRequestId: undefined };
      const sameMethod = folder.requests.filter((req) => req.method.toUpperCase() === item.method.toUpperCase());
      const canonical = sameMethod.find((req) => plan.source === 'openapi'
        ? req.name.trim() === item.name.trim() // Paths are case-sensitive.
        : normalizedName(req.name) === normalizedName(item.name));
      if (canonical) return { ...item, action: 'skip', existingRequestId: canonical.id };

      // Old imports were named by summary. A legacy alias is safe only when one incoming and one saved item match.
      const legacyName = item.legacyName && normalizedName(item.legacyName);
      if (!legacyName) return { ...item, action: 'add', existingRequestId: undefined };
      const legacyKey = matchKey(item, legacyName);
      if (canonicalKeys.has(legacyKey) || legacyCounts.get(legacyKey) !== 1) {
        return { ...item, action: 'add', existingRequestId: undefined };
      }
      const [match, duplicate] = sameMethod.filter((req) => normalizedName(req.name) === legacyName);
      if (duplicate) return { ...item, action: 'add', existingRequestId: undefined };
      if (!match) return { ...item, action: 'add', existingRequestId: undefined };
      return { ...item, action: 'skip', existingRequestId: match.id };
    }),
  };
}
