import type { PageId } from '../application/screen';

/** The address bar is the only router: #/<page>, #/cases/<workspace id>, #/case/<workspace id>/<test case id>. */

export function pageFromHash(known: ReadonlyArray<{ id: PageId }>, hash = window.location.hash): PageId {
  const raw = hash.replace(/^#\/?/, '');
  if (raw === 'cases' || raw.startsWith('cases/')) return 'cases';
  return known.find((p) => p.id === raw)?.id ?? 'overview';
}

/** Workspace case list route: #/cases or #/cases/<workspace id>. */
export function casesFromHash(hash = window.location.hash): { workspaceId?: string } | null {
  const raw = hash.replace(/^#\/?/, '');
  if (raw === 'cases') return {};
  const match = raw.match(/^cases\/([^/]+)$/);
  if (!match) return null;
  try {
    return { workspaceId: decodeURIComponent(match[1]!) };
  } catch {
    return null;
  }
}

/** A shared test case opened from a link in an exported bug report or the web editor. */
export function caseFromHash(hash = window.location.hash): { workspaceId: string; id: string } | null {
  const match = hash.replace(/^#\/?/, '').match(/^case\/([^/]+)\/(.+)$/);
  if (!match) return null;
  try {
    return { workspaceId: decodeURIComponent(match[1]!), id: decodeURIComponent(match[2]!) };
  } catch {
    return null;
  }
}
