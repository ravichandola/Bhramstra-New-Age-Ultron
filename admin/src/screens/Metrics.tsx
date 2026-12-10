import { Card, Field, Note, Pill, Select, Table, TableWrap, TBody, Td, Th, THead, Tr, type BadgeTone } from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { teamMetrics, type TeamMetric } from '../api';
import { PageHead, ROW } from '../ui';
import { useLoad } from '../useLoad';

const METRICS: TeamMetric['metric'][] = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'];
/** Good up to the first number, poor above the second (web.dev thresholds). */
const LIMITS: Record<TeamMetric['metric'], [number, number]> = {
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  FCP: [1800, 3000],
  TTFB: [800, 1800],
};

export function rate(metric: TeamMetric['metric'], p75: number): 'ok' | 'warn' | 'error' {
  const [good, poor] = LIMITS[metric];
  return p75 <= good ? 'ok' : p75 <= poor ? 'warn' : 'error';
}

const TONE: Record<ReturnType<typeof rate>, BadgeTone> = { ok: 'success', warn: 'warning', error: 'danger' };

export function show(metric: TeamMetric['metric'], value: number): string {
  if (metric === 'CLS') return value.toFixed(2);
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
}

/** Web Vitals measured while the team recorded its shared test cases: the 75th percentile per page. */
export function Metrics({ workspace }: ScreenProps) {
  const [days, setDays] = useState(30);
  const metrics = useLoad(() => teamMetrics(workspace.id, days), [workspace.id, days]);
  const pages = useMemo(() => {
    const byPage = new Map<string, Map<string, TeamMetric>>();
    for (const m of metrics.data ?? []) {
      if (!byPage.has(m.page)) byPage.set(m.page, new Map());
      byPage.get(m.page)!.set(m.metric, m);
    }
    return [...byPage.entries()];
  }, [metrics.data]);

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
      {metrics.error && <Note tone="error">{metrics.error}</Note>}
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
                            <Pill tone={TONE[rating]} className={rating}>{show(name, m.p75)}</Pill>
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
