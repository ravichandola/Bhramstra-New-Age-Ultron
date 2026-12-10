import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { teamMetrics, type TeamMetric } from '../api';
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
      <div>
        <h1>Team metrics</h1>
        <p className="lead">
          Web Vitals measured while the team recorded the test cases it shared, per page. Each value is the 75th percentile:
          three in four visits were at least this fast.
        </p>
      </div>
      <div className="row">
        <div className="field">
          <label htmlFor="metric-days">Period</label>
          <select id="metric-days" className="select sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </div>
      </div>
      {metrics.error && <p className="note error">{metrics.error}</p>}
      {metrics.data?.length === 0 && (
        <section className="card">
          <p className="note">No Web Vitals in this period. They come with each test case a tester submits from a recording with Web Vitals turned on.</p>
        </section>
      )}
      {pages.length > 0 && (
        <div className="table-wrap">
          <table className="t" data-testid="metrics-table">
            <thead>
              <tr>
                <th>Page</th>
                {METRICS.map((m) => <th key={m}>{m}</th>)}
              </tr>
            </thead>
            <tbody>
              {pages.map(([page, byMetric]) => (
                <tr key={page} data-testid="metrics-row">
                  <td><b style={{ fontWeight: 500 }}>{page}</b></td>
                  {METRICS.map((name) => {
                    const m = byMetric.get(name);
                    return (
                      <td key={name}>
                        {m ? (
                          <span title={`${m.samples} ${m.samples === 1 ? 'sample' : 'samples'} from ${m.testCases} ${m.testCases === 1 ? 'test case' : 'test cases'}, ${Math.round(m.goodShare * 100)}% good`}>
                            <span className={`pill ${rate(name, m.p75)}`}>{show(name, m.p75)}</span>
                          </span>
                        ) : <span className="muted">–</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
