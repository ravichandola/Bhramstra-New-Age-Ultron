import type { SpecOperation } from '@bhramastra/api-contracts';

/** An operation kept from a spec, as the database returns it. */
export interface KeptOperation {
  id: string;
  specRevisionId: string;
  specKey: string;
  specTitle: string;
  method: SpecOperation['method'];
  pathTemplate: string;
  operationId: string | null;
  summary: string | null;
  tags: string[];
  details: { bodyKeys?: string[]; statuses?: string[]; example?: SpecOperation['example'] };
}

/** A person's confirmed link between a recorded step and an operation. */
export interface EvidenceLink {
  id: string;
  operationId: string;
  stepRef: string;
  requestId: string | null;
  confidence: number;
  reason: string;
  reviewedAt: string;
  reviewedByName: string | null;
}

export interface CoverageRow {
  operationId: string;
  specKey: string;
  method: string;
  pathTemplate: string;
  linkCount: number;
  stepRefs: string[];
}

/** What the matcher needs, from what the database kept. */
export function toSpecOperation(op: KeptOperation): SpecOperation {
  return {
    id: op.id, method: op.method, pathTemplate: op.pathTemplate,
    ...(op.operationId ? { operationId: op.operationId } : {}),
    ...(op.summary ? { summary: op.summary } : {}),
    tags: op.tags,
    bodyKeys: op.details.bodyKeys ?? [],
    statuses: op.details.statuses ?? [],
    ...(op.details.example ? { example: op.details.example } : {}),
  };
}

/** Rows with no reviewed link first, filtered by a search text and, optionally, only those without a link. */
export function filterCoverage(rows: CoverageRow[], search: string, onlyUncovered: boolean): CoverageRow[] {
  const needle = search.trim().toLowerCase();
  return rows
    .filter((r) => (!onlyUncovered || r.linkCount === 0)
      && (!needle || `${r.method} ${r.pathTemplate} ${r.specKey}`.toLowerCase().includes(needle)))
    .sort((a, b) => a.linkCount - b.linkCount || a.pathTemplate.localeCompare(b.pathTemplate) || a.method.localeCompare(b.method));
}

export function coverageSummary(rows: CoverageRow[]): { total: number; covered: number; percent: number } {
  const covered = rows.filter((r) => r.linkCount > 0).length;
  return { total: rows.length, covered, percent: rows.length === 0 ? 0 : Math.round((covered / rows.length) * 100) };
}
