import { EmptyState, Field, Input, Note, Table, TableWrap, TBody, Td, Th, THead, Tr, TableEmpty } from '@bhramastra/ui';
import { Link2 } from 'lucide-react';
import { useState } from 'react';
import { useServices } from '../../application/services';
import { coverageSummary, filterCoverage } from '../../domain/evidence';
import { LoadError, Loading, ROW } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';

/** Which operations of the kept specs have at least one reviewed link. A table with a filter. */
export function CoverageView({ workspaceId }: { workspaceId: string }) {
  const { evidence } = useServices();
  const coverage = useLoad(() => evidence.coverage(workspaceId), [workspaceId]);
  const [search, setSearch] = useState('');
  const [onlyUncovered, setOnlyUncovered] = useState(false);

  if (coverage.error && !coverage.data) {
    return <LoadError what="coverage" error={coverage.error} onRetry={() => void coverage.reload()} />;
  }
  if (!coverage.data) return <Loading>Loading coverage…</Loading>;
  if (coverage.data.length === 0) {
    return (
      <EmptyState
        testId="coverage-empty" icon={Link2} title="No spec is kept for matching"
        hint="Import an OpenAPI spec in the API Workbench and keep it for matching. Its operations then show here."
      />
    );
  }

  const rows = filterCoverage(coverage.data, search, onlyUncovered);
  const { total, covered, percent } = coverageSummary(coverage.data);
  return (
    <>
      <p className="m-0 text-[13.5px] text-text">{covered} of {total} operations have a reviewed link ({percent}%)</p>
      <div className={ROW}>
        <Field label="Search" id="coverage-search" className="flex-[2_1_240px]">
          <Input type="search" size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Method, path or spec" />
        </Field>
        <label className="flex items-center gap-2 pb-2 text-[13px] text-text">
          <input type="checkbox" checked={onlyUncovered} onChange={(e) => setOnlyUncovered(e.target.checked)} />
          Only without a link
        </label>
      </div>
      <TableWrap label="Operation coverage">
        <Table className="min-w-[640px]">
          <THead>
            <Tr><Th>Operation</Th><Th>Spec</Th><Th>Reviewed links</Th><Th>Steps</Th></Tr>
          </THead>
          <TBody>
            {rows.map((r) => (
              <Tr key={r.operationId} data-testid="coverage-row">
                <Td className="font-mono">{r.method} {r.pathTemplate}</Td>
                <Td muted>{r.specKey}</Td>
                <Td>{r.linkCount === 0 ? 'None' : r.linkCount}</Td>
                <Td muted>{r.stepRefs.join(', ') || '-'}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {rows.length === 0 && <TableEmpty>Nothing matches. Clear the search or the filter.</TableEmpty>}
      </TableWrap>
      <Note>Only a person's confirmed links count. A match the tool suggests but nobody confirmed does not.</Note>
    </>
  );
}
