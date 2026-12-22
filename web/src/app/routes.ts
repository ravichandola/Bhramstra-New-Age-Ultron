import type { PageId } from '../application/screen';

/** The address bar is the only router: #/<page>, #/cases/<workspace id>, #/case/<workspace id>/<test case id>[/flow]. */

export function pageFromHash(known: ReadonlyArray<{ id: PageId }>, hash = window.location.hash): PageId {
  const raw = hash.replace(/^#\/?/, '').split('?')[0] ?? '';
  if (raw === 'cases' || raw.startsWith('cases/')) return 'cases';
  if (raw.startsWith('reports/')) return 'reports';
  return known.find((p) => p.id === raw)?.id ?? 'overview';
}

/** One run's report: #/reports/<run id>. */
export function runFromHash(hash = window.location.hash): string | null {
  const match = hash.replace(/^#\/?/, '').match(/^reports\/([^/?]+)$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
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
/** True when a route asks for distraction-free focus mode (`#/workbench?focus=1`). */
export function focusFromHash(hash = window.location.hash): boolean {
  const query = hash.split('?')[1] ?? '';
  return new URLSearchParams(query).get('focus') === '1';
}

export function caseFromHash(hash = window.location.hash): { workspaceId: string; id: string; flow?: true } | null {
  const match = hash.replace(/^#\/?/, '').match(/^case\/([^/]+)\/(.+?)(\/flow)?$/);
  if (!match) return null;
  try {
    return { workspaceId: decodeURIComponent(match[1]!), id: decodeURIComponent(match[2]!), ...(match[3] ? { flow: true as const } : {}) };
  } catch {
    return null;
  }
}
