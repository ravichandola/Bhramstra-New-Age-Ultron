# Web Vitals

Bhramastra measures LCP, INP, CLS, FCP, TTFB and long tasks while you record (per step) and during Deep scans (per page).

```mermaid
flowchart LR
  Page["Collector in the page<br/>at document start"] --> Window["Step window<br/>500 ms quiet period"]
  Window --> Store["vitalsEvents (Dexie)"]
  Store --> Tab["Metrics tab: p75, per step, compare, export"]
  Deep["Deep scan per page"] --> Report["Scan report"]
  Store -->|"team submit"| Team["Admin Console: Team metrics"]
```

## Rules

- Summaries are the 75th percentile (nearest rank) with the number of samples.
- In-app route changes have no LCP, FCP or TTFB and are left out of those summaries.

| Metric | Good | Needs improvement | Poor |
| --- | --- | --- | --- |
| LCP | ≤ 2500 ms | ≤ 4000 ms | above |
| INP | ≤ 200 ms | ≤ 500 ms | above |
| CLS | ≤ 0.1 | ≤ 0.25 | above |
| FCP | ≤ 1800 ms | ≤ 3000 ms | above |
| TTFB | ≤ 800 ms | ≤ 1800 ms | above |

## Comparing runs

Two recordings are matched by step, two Deep scans by page. A metric has **regressed** when its rating drops or it is more than 10% worse; a change within 5% is **same**. One run each is noisy, and the panel says so. JSON and CSV exports include the comparison.

## Code

`src/collector/` (collector and step windows), `src/entrypoints/vitals.content.ts`, `src/features/metrics/` (thresholds, compare, export, tab), `server/scan/crawler.ts` (Deep scan).
