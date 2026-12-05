# Build, Testing & Chrome Deployment

## Build Pipeline

Running `pnpm build` executes four sequential steps defined in [package.json](../package.json):

```mermaid
flowchart LR
  Prep["1. wxt prepare (.wxt types)"] --> TSC["2. tsc --noEmit (strict TS)"]
  TSC --> Build["3. wxt build (.output/chrome-mv3)"]
  Build --> Mirror["4. Copy to dist/ (Load unpacked mirror)"]
```

Both `.output/chrome-mv3/` and `dist/` contain the identical unpacked Manifest V3 package:
- `manifest.json` (`side_panel`, `background`, `icons`, `action.default_icon`)
- `sidepanel.html`, `background.js`, `chunks/`, `assets/` (bundled Inter, Source Serif 4, JetBrains Mono `.woff`/`.woff2` + Tailwind CSS)
- `icons/icon-{16,32,48,128}.png` and `icons/icon.svg`

## Automated Test Suites

### 1. Vitest + React Testing Library (`pnpm test`)
Configured in [vitest.config.ts](../vitest.config.ts) with `jsdom` and `fake-indexeddb` ([setup.ts](../src/test/setup.ts)):

| Test File | Coverage |
|---|---|
| [theme.test.tsx](../src/features/theme/__tests__/theme.test.tsx) | 4-mode cycling order, `data-theme`, `logoVariant` (`amber`/`cobalt`), `chrome.storage.local` persistence & hydration |
| [timer.test.ts](../src/store/__tests__/timer.test.ts) | `computeActiveDurationMs` across open, paused, and multi-segment sessions + `mm:ss` formatting |
| [sessionState.test.ts](../src/store/__tests__/sessionState.test.ts) | Target gate, Idle → Recording → Pause → Resume → Stop, panel reopen re-hydration, checkpoint addition |
| [panelUi.test.tsx](../src/features/__tests__/panelUi.test.tsx) | Empty states, Actions filtering/sorting/expansion, `> 200` item virtualization, Metrics, and `.spec.ts` / JSON / CSV exports |

### 2. Playwright MV3 Extension E2E (`pnpm test:e2e`)
Configured in [playwright.config.ts](../playwright.config.ts) and implemented in [happy-path.spec.ts](../e2e/happy-path.spec.ts):
- Launches Chromium with `--load-extension=.output/chrome-mv3`.
- Verifies all 4 themes, typography (`Source Serif 4` `16px` in Reading, `JetBrains Mono` `13px` in Matrix), logo variants, and zero horizontal overflow at **`360px`** and **`420px`** widths.
- Exercises Target selection → Start → Live timeline → Checkpoint picker & submission → Pause/Resume timer freeze → Panel reload survival → Actions expand → Metrics tiles/chart/table → Export `.spec.ts` / `.json` / `.csv` → Stop.

### 3. Legacy Backend QA Suite (`tests/`)
Playwright tests `qa-101.spec.ts` through `qa-108.spec.ts` with local fixture server `tests/fixture/server.mjs` verify the standalone collector backend (`src/background/worker.ts` + `src/content/recorder.ts`).

## Setup & Load Unpacked in Chrome

```bash
pnpm install
pnpm build
pnpm test
pnpm test:e2e
```

1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select either `.output/chrome-mv3` or `dist`.
4. Click the **Bhramastra** amber toolbar icon to open the side panel.
5. After subsequent builds (`pnpm build`), click the **Reload** icon on the Bhramastra extension card in `chrome://extensions`.
