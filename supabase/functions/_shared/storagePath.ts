/**
 * True when `path` names a file under `<workspace>/<folder>/`. Refuses anything a URL parser could rewrite
 * (dot segments, backslashes, percent escapes), which would otherwise step into another workspace's folder.
 */
export function isWorkspaceFile(path: string, workspaceId: string, folder: 'runs' | 'scans' | 'test-cases' | 'blocks'): boolean {
  if (!path.startsWith(`${workspaceId}/${folder}/`) || /[\\%?#]/.test(path)) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}
