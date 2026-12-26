/** The only characters a stored file path may use. Every path the extension builds uses only these. */
const SAFE_PATH = /^[A-Za-z0-9._/-]+$/;

/**
 * True when `path` names a file under `<workspace>/<folder>/`. Only letters, digits, `.`, `_`, `-` and `/` are
 * allowed, and no segment may be empty, `.` or `..`. An allow-list, not a list of refused characters: a URL parser
 * drops tabs and line breaks before it resolves `..`, so `.<tab>.` would otherwise step into another workspace.
 * private.is_workspace_file in supabase/migrations/20270118090000_storage_path_guard.sql is the same check.
 */
export function isWorkspaceFile(path: string, workspaceId: string, folder: 'runs' | 'scans' | 'test-cases' | 'blocks'): boolean {
  if (!path.startsWith(`${workspaceId}/${folder}/`) || !SAFE_PATH.test(path)) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}
