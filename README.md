# Bhramastra

Bhramastra is a Chrome extension for recording and reviewing manual web testing sessions. It runs in the Chrome side panel and captures actions, route changes, checkpoints, and coverage gaps as you test. You can review the session and export test steps or a Playwright script.

```mermaid
flowchart LR
  Record["Record a browser session"] --> Review["Review actions and checkpoints"]
  Review --> Export["Export test steps and session data"]
```

## Get started

You need Node.js, pnpm, and Google Chrome. Use a Node version that meets the build tool requirements in the [testing guide](./docs/testing-and-deployment.md).

```bash
pnpm install --frozen-lockfile
pnpm build
```

1. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
2. Select **Load unpacked**, then choose `.output/chrome-mv3`. The build also copies the package to `dist`.
3. Open the web app you want to test. Click the **Bhramastra** toolbar icon to open the side panel.
4. Choose an environment label and click **Start recording**. Add a page label if you want the steps grouped by page.
5. Test the application, optionally add checkpoints, and click **Stop**. Use **Actions** to review captured steps or **Export** to download them.

The environment label describes the session. The recorder uses the browser tab to determine which application to capture. Export supports Playwright (`.spec.ts`), Markdown (`.md`), JSON, and CSV.

For an on-demand QA audit, open **Scan**. **Quick audit** checks the active page. **Deep scan** uses a local Playwright companion to inspect approved routes and collect runtime findings. [Exploratory Scan guide](./docs/exploratory-scan-implementation.md)

## Develop and verify

```bash
pnpm dev
pnpm typecheck
pnpm test
```

The [testing and deployment guide](./docs/testing-and-deployment.md) covers the browser test, build outputs, and loading changes into Chrome.

## Documentation

| Document | What it covers |
| --- | --- |
| [Documentation index](./docs/README.md) | Reading paths and repository map |
| [System architecture](./docs/architecture.md) | Extension runtime, recording lifecycle, and module boundaries |
| [Side panel guide](./docs/sidepanel-ui.md) | Recording, reviewing, metrics, and export |
| [Data and recording collector](./docs/data-layer-and-collector.md) | Storage, Chrome messages, capture scope, and privacy |
| [Theme and design tokens](./docs/theming-and-design-tokens.md) | Theme state, styling, typography, and accessibility |
| [Testing and deployment](./docs/testing-and-deployment.md) | Local setup, build commands, test suites, and troubleshooting |
| [Exploratory Scan guide](./docs/exploratory-scan-implementation.md) | Quick and Deep workflows, setup, architecture, domain rules, and report interpretation |
| [Automation failure scenarios](./docs/automation-failure-scenarios.md) | Why recorded tests break on the next run (tabs, dialogs, dates, duplicate data, environments) and how the export handles each case |
