# Core Web Vitals & Performance Telemetry — Requirements and Integration Plan

This document captures the finalized v1 requirements for Core Web Vitals telemetry across Bhramastra's **Recording Flow** and **Deep Scan**, mapped directly to the active codebase.

## 1. Confirmed Decisions

| Decision Area | Final Choice |
| :--- | :--- |
| **Scope** | Recording flow **and** Deep Scan (both in v1) |
| **Engine** | Bhramastra's own runtime: Chrome MV3 WXT extension (Recording) + Playwright Chromium (Deep Scan) |
| **Summary Aggregation** | **p75** (nearest-rank method) |
| **UI Settle Window** | **500ms** quiet window (configurable) |
| **Export (JSON / CSV)** | Required in **v1** |
| **Run-to-run Comparison** | Required in **v1** |

## 2. Scope & Architecture Mapping

Deep Scan captures **per-page** (hard navigation) metrics in v1. Per-step breakdown applies only to the Recording flow in v1 (Deep Scan has no user-authored step sequence).

### Active Codebase Integration Targets

1. **Recording Flow (Chrome MV3 Extension via WXT)**
   - **Content script:** [`src/entrypoints/content.ts`](../src/entrypoints/content.ts) (active recorder; [`src/content/recorder.ts`](../src/content/recorder.ts) and [`src/background/worker.ts`](../src/background/worker.ts) are legacy collector files and should not be targeted).
   - **Document-start vitals hook:** Dedicated `document_start` WXT content script entrypoint (with `world: 'MAIN'` → `window.postMessage` bridge to isolated content script if needed, or `chrome.scripting.registerContentScripts` / `executeScript({ injectImmediately: true })`).
   - **Background service worker:** [`src/entrypoints/background.ts`](../src/entrypoints/background.ts) (`webNavigation.onCommitted`, `webNavigation.onHistoryStateUpdated`, `chrome.storage.local` event queue).
   - **Session drain & IndexedDB persistence:** [`src/services/liveSessionService.ts`](../src/services/liveSessionService.ts) and [`src/storage/db.ts`](../src/storage/db.ts) (`bhramastra_panel_db`).
2. **Deep Scan (Playwright Chromium)**
   - **Crawler:** [`server/scan/crawler.ts`](../server/scan/crawler.ts) using `context.addInitScript` / `page.addInitScript` (`injectBeforeLoad` equivalent) and `page.exposeFunction` / `page.evaluate`.
   - **Scan contracts & UI:** [`src/scan/contracts.ts`](../src/scan/contracts.ts), [`src/scan/report.ts`](../src/scan/report.ts), [`src/features/scan/ScanPageResults.tsx`](../src/features/scan/ScanPageResults.tsx).
3. **Metrics & UI**
   - **Utilities & types:** [`src/features/metrics/metricsUtils.ts`](../src/features/metrics/metricsUtils.ts), `webVitalsTypes.ts`, `webVitalsThresholds.ts`.
   - **Metrics tab UI:** [`src/features/metrics/MetricsTab.tsx`](../src/features/metrics/MetricsTab.tsx).

---

## 3. Functional Requirements

### FR-1: Collector Injection Abstraction (`CollectorInjector`)

All runtime-specific injection sits behind a shared interface so the collector script stays decoupled from Chrome MV3 vs Playwright:

```ts
export interface CollectorInjector {
  injectBeforeLoad(script: string): Promise<void>; // must execute before page JS
  onMessage(cb: (payload: VitalsEvent) => void): void; // collector -> app channel
}
```

- **Document-start requirement:** Injection must occur at `document_start` before page JavaScript executes; otherwise FCP and LCP entries can be missed.
- **Channel:** Extension uses `window.postMessage` (MAIN -> ISOLATED, if in MAIN world) + `chrome.runtime.sendMessage` -> `background.ts`. Playwright uses `addInitScript` + `exposeFunction` (or `evaluate` readout).

### FR-2: Step Windowing & SPA Handling

- **UI settle window:** Default `500ms` quiet window after an action completes (configurable via `VitalsCollectorConfig.settleWindowMs`).
- **Navigation types:** Distinguish hard navigations (`navigate`, `reload`, `back-forward`, `prerender`) from SPA route transitions (`spa-soft`).
- **Long tasks:** Track count, total duration, and max duration per step/page window.

### FR-5: Rating & p75 Aggregation

- **`p75(values: number[])`:** Pure function using the **nearest-rank** method:
  - Sort valid finite numbers ascending without mutating input.
  - Index = `Math.ceil(0.75 * N) - 1`.
  - Edge cases: `0` values → `null` (`N/A`), `1` value → that value.
- **Core Web Vitals thresholds (`rateMetric`):**
  - `LCP`: Good `<= 2500ms`, Needs Improvement `<= 4000ms`, Poor `> 4000ms`
  - `INP`: Good `<= 200ms`, Needs Improvement `<= 500ms`, Poor `> 500ms`
  - `CLS`: Good `<= 0.1`, Needs Improvement `<= 0.25`, Poor `> 0.25`
  - `FCP`: Good `<= 1800ms`, Needs Improvement `<= 3000ms`, Poor `> 3000ms`
  - `TTFB`: Good `<= 800ms`, Needs Improvement `<= 1800ms`, Poor `> 1800ms`
- **Display rules:**
  - Summary cards show **p75 value + rating + `"N samples"`** (since small flows, e.g. 5 steps, are statistically noisy).
  - Per-step table shows raw values for each step.
  - **SPA exclusion:** For `spa-soft` steps, `LCP`, `FCP`, and `TTFB` are `N/A` and **must not** be included in p75 aggregation (only `INP`, `CLS`, and Long Tasks apply).

### FR-8: Export (Required in v1)

- **JSON export:** Full raw data including values, ratings, attribution, `navigationType`, and timing metadata.
- **CSV export:** Flat table with columns:
  `step, page, navType, LCP, INP, CLS, FCP, TTFB, rating, longTasks`
- **Comparison export:** Includes `baseline`, `current`, `delta` (absolute and `%`), and `trend` columns.

### FR-9: Run-to-Run Comparison (Required in v1)

- **Recording flow runs:** Compare two runs of the same flow (`current` vs `baseline`, defaulting to the previous run).
  - Match steps by `stepId` / action order.
  - If the flow was edited, unmatched steps appear cleanly as `new` or `removed` without crashing.
- **Deep Scan runs:** Compare two Deep Scan runs page-wise, matched by normalized URL.
- **Delta & Trend Rules:**
  - Per metric: `baseline`, `current`, delta (absolute + `%`), and trend badge (`improved` | `regressed` | `same`).
  - **Regression rule (configurable):** Rating bucket dropped (e.g. `good` → `needs-improvement`) **OR** value worsened by more than `10%` (`regressionThresholdPct`).
  - **Noise tolerance band:** Changes within `±5%` (`compareTolerancePct`) without a rating bucket drop are marked `same`.
  - **Summary vs Step:** Summary level compares `p75` values; step/page level compares per-step/per-page deltas.
  - **UI note:** Display `"single-run, noise possible"` caveat on comparison views.

---

## 4. Acceptance Criteria

1. Recording flow captures Core Web Vitals (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`) + Long Tasks via `document_start` injection without missing initial FCP/LCP.
2. Step correlation uses configurable `500ms` quiet settle window.
3. SPA steps mark `LCP`/`FCP`/`TTFB` as `N/A` and exclude them from p75 summary calculation.
4. Summary cards and per-step table render accurate ratings (`good` / `needs-improvement` / `poor`).
5. Per-step detail drawer displays attribution and timing breakdown.
6. Purged/old stored sessions without vitals fields load safely with no migration errors.
7. Deep Scan captures per-page hard-navigation vitals in Playwright and attaches them to `PageResult`.
8. Filters work in Metrics tab (e.g. rating, navigation type).
9. Summary cards display **p75 + sample count** (`"N samples"`).
10. Unit tests for `p75` cover: empty, single element, even length, odd length, and duplicates.
11. Selecting two runs displays the per-step delta table and regression badges.
12. Editing a flow produces `new` / `removed` badges for unmatched steps without crashing.
13. JSON and CSV exports contain all required fields/columns, and comparison export includes baseline, current, and delta columns.
14. Deep Scan page list displays each page's rating, and two Deep Scan runs can be compared page-wise.

---

## 5. Phased Implementation Plan

| Phase | Work | Target Files | Status |
| :--- | :--- | :--- | :--- |
| **1** | Types, thresholds, `rateMetric`, `p75`, summary aggregation, unit tests | `src/features/metrics/webVitalsTypes.ts`, `webVitalsThresholds.ts`, `metricsUtils.ts`, `__tests__/webVitals.test.ts` | **Implemented** |
| **2** | Collector script (`web-vitals/attribution` + Long Tasks, bundled string) | [`src/collector/vitalsCollector.ts`](../src/collector/vitalsCollector.ts) | **Implemented** |
| **3** | `CollectorInjector` adapters, message channel, 500ms settle windowing | [`src/entrypoints/vitals.content.ts`](../src/entrypoints/vitals.content.ts), [`content.ts`](../src/entrypoints/content.ts), [`background.ts`](../src/entrypoints/background.ts), [`liveSessionService.ts`](../src/services/liveSessionService.ts), [`stepVitalsWindow.ts`](../src/collector/stepVitalsWindow.ts) | **Implemented** |
| **4** | Storage persistence (Dexie v4 + `ScanRun` contracts, old sessions safe) | [`src/storage/db.ts`](../src/storage/db.ts), [`src/types/session.ts`](../src/types/session.ts), [`src/scan/contracts.ts`](../src/scan/contracts.ts), [`src/scan/redact.ts`](../src/scan/redact.ts) | **Implemented** |
| **5** | Metrics tab UI (p75 cards + sample count, per-step table, detail drawer, filters) | [`src/features/metrics/MetricsTab.tsx`](../src/features/metrics/MetricsTab.tsx) + subcomponents | **Implemented** |
| **6** | Deep Scan per-page capture + page list ratings UI | [`server/scan/crawler.ts`](../server/scan/crawler.ts), [`src/features/scan/ScanPageResults.tsx`](../src/features/scan/ScanPageResults.tsx) | **Implemented** |
| **7** | JSON & CSV export (raw, flat table, comparison) | [`src/features/metrics/metricsExport.ts`](../src/features/metrics/metricsExport.ts) | **Implemented** |
| **8** | Run-to-run comparison logic & UI (step + Deep Scan URL matching) | [`src/features/metrics/metricsCompare.ts`](../src/features/metrics/metricsCompare.ts), [`VitalsCompareSection.tsx`](../src/features/metrics/VitalsCompareSection.tsx) | **Implemented** |
