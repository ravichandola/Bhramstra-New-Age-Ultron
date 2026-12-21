import type { SavedRequestContent } from '@bhramastra/api-contracts';

export interface RequestChange {
  section: 'Method' | 'URL' | 'Query parameters' | 'Headers' | 'Body' | 'Variables' | 'Settings';
  change: 'changed' | 'added' | 'removed';
  /** The name of the row, when there is one. */
  name?: string;
}

interface Row { key: string; value: string; enabled?: boolean }

/** Rows are matched by name and, for repeated names, by their order. */
function diffRows(section: RequestChange['section'], before: readonly Row[], after: readonly Row[]): RequestChange[] {
  const index = (rows: readonly Row[]) => {
    const seen = new Map<string, number>();
    return new Map(rows.map((row) => {
      const n = (seen.get(row.key) ?? 0) + 1;
      seen.set(row.key, n);
      return [`${row.key}\u0000${n}`, row] as const;
    }));
  };
  const a = index(before);
  const b = index(after);
  const out: RequestChange[] = [];
  for (const [id, row] of b) {
    const old = a.get(id);
    if (!old) out.push({ section, change: 'added', name: row.key });
    else if (old.value !== row.value || (old.enabled ?? true) !== (row.enabled ?? true)) out.push({ section, change: 'changed', name: row.key });
  }
  for (const [id, row] of a) if (!b.has(id)) out.push({ section, change: 'removed', name: row.key });
  return out;
}

function sameSettings(
  a: SavedRequestContent['definition']['settings'],
  b: SavedRequestContent['definition']['settings'],
): boolean {
  return a.followRedirects === b.followRedirects
    && a.maxRedirects === b.maxRedirects
    && (a.allowDowngrade === true) === (b.allowDowngrade === true)
    && a.timeouts.connectMs === b.timeouts.connectMs
    && a.timeouts.headersMs === b.timeouts.headersMs
    && a.timeouts.totalMs === b.timeouts.totalMs;
}

/** What differs between two saved versions, for the note shown when a save finds someone else's version. */
export function diffContent(before: SavedRequestContent, after: SavedRequestContent): RequestChange[] {
  const x = before.definition;
  const y = after.definition;
  const changes: RequestChange[] = [];
  if (x.method !== y.method) changes.push({ section: 'Method', change: 'changed' });
  if (x.url !== y.url) changes.push({ section: 'URL', change: 'changed' });
  changes.push(...diffRows('Query parameters', x.query, y.query));
  changes.push(...diffRows('Headers', x.headers, y.headers));
  if (JSON.stringify(x.body) !== JSON.stringify(y.body)) changes.push({ section: 'Body', change: 'changed' });
  changes.push(...diffRows('Variables', before.variables, after.variables));
  if (!sameSettings(x.settings, y.settings)) changes.push({ section: 'Settings', change: 'changed' });
  return changes;
}

/** "Headers: Accept changed", for a list under the conflict note. */
export function describeChange(change: RequestChange): string {
  const what = change.name ? `${change.section}: ${change.name}` : change.section;
  return `${what} ${change.change}`;
}
