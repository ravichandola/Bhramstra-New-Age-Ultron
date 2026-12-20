import { Card, Field, Note, Pill, Select, Table, TableWrap, TBody, Td, Th, THead, Tr, type BadgeTone } from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { byPage, formatMetric, METRICS, rate } from '../../domain/reports';
import { LoadError, Loading, PageHead, ROW } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';

const TONE: Record<ReturnType<typeof rate>, BadgeTone> = { ok: 'success', warn: 'warning', error: 'danger' };

/** Web Vitals measured while the team recorded its shared test cases: the 75th percentile per page. */
export function MetricsPage({ workspace }: ScreenProps) {
  const { reports } = useServices();
  const [days, setDays] = useState(30);
  const metrics = useLoad(() => reports.teamMetrics(workspace.id, days), [workspace.id, days]);
  const pages = useMemo(() => byPage(metrics.data ?? []), [metrics.data]);

  return (
    <>
      <PageHead
        title="Team metrics"
        lead={
          <>
            Web Vitals measured while the team recorded the test cases it shared, per page. Each value is the 75th percentile:
            three in four visits were at least this fast.
          </>
        }
      />
      <div className={ROW}>
        <Field label="Period" id="metric-days">
          <Select size="small" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </Select>
        </Field>
      </div>
      {metrics.error && <LoadError what="the metrics" error={metrics.error} stale={metrics.stale} onRetry={() => void metrics.reload()} />}
      {!metrics.data && !metrics.error && <Loading>Loading metrics…</Loading>}
      {metrics.data?.length === 0 && (
        <Card as="section">
          <Note>No Web Vitals in this period. They come with each test case a tester submits from a recording with Web Vitals turned on.</Note>
        </Card>
      )}
      {pages.length > 0 && (
        <TableWrap label="Web Vitals per page">
          <Table data-testid="metrics-table">
            <THead>
              <Tr>
                <Th>Page</Th>
                {METRICS.map((m) => <Th key={m}>{m}</Th>)}
              </Tr>
            </THead>
            <TBody>
              {pages.map(([page, byMetric]) => (
                <Tr key={page} data-testid="metrics-row">
                  <Td className="font-medium">{page}</Td>
                  {METRICS.map((name) => {
                    const m = byMetric.get(name);
                    const rating = m ? rate(name, m.p75) : null;
                    return (
                      <Td key={name}>
                        {m && rating ? (
                          <span title={`${m.samples} ${m.samples === 1 ? 'sample' : 'samples'} from ${m.testCases} ${m.testCases === 1 ? 'test case' : 'test cases'}, ${Math.round(m.goodShare * 100)}% good`}>
                            {/* The rating class stays as a hook for tests; the tone gives the colour. */}
                            <Pill tone={TONE[rating]} className={rating}>{formatMetric(name, m.p75)}</Pill>
                          </span>
                        ) : <span className="text-muted">–</span>}
                      </Td>
                    );
                  })}
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}
    </>
  );
}
