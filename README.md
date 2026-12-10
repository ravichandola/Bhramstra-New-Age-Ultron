# Bhramastra

Bhramastra is a Chrome extension for recording and reviewing manual web testing sessions. It runs in the Chrome side panel and captures actions, route changes, checkpoints, and coverage gaps as you test. You can review the session, turn it into test cases, run regression suites, audit pages, and export test steps or a Playwright script.

Everything works on one computer without an account. A team can also sign in and share test cases, suites, runs, scans and settings through Supabase, managed from the web-based Admin Console.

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

## Work as a team

Sign in from the side panel, then create or join a workspace from the ⋮ menu. Submitted test cases are reviewed by real accounts, and owners and admins manage members, rules, runs, scans, metrics and CI tokens in the [Admin Console](./docs/admin-console.md). To use your own Supabase project, see [Sign-in](./docs/sign-in.md) and [Set up the database](./docs/admin-console.md#set-up-the-database-and-functions).

## Run everything locally

With Docker Desktop installed, one command starts Docker, the local Supabase database, the extension in a development Chrome window and the Admin Console (http://localhost:5174):

```bash
pnpm install   # first time only
pnpm start
```

The local database is separate from the hosted one. Create an account in the side panel with any email address; the 6-digit code arrives at http://127.0.0.1:54324. Google, Microsoft and GitHub sign-in do not work locally. Ctrl+C stops the extension and console; `pnpm db:stop` stops the database. `pnpm start --cloud` runs against the hosted project in `.env` without Docker.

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
| [Testing](./docs/testing.md) | Unit tests, backend end-to-end tests against a local Supabase, and CI |
| [Sign-in](./docs/sign-in.md) | Supabase project and sign-in providers |
| [Admin Console](./docs/admin-console.md) | Team management, database and function setup, hosting, and invite emails |
| [Supabase backend](./docs/supabase-backend-plan.md) | What is shared, the data model, sync, and review rules |
| [Regression suite](./docs/regression-suite-plan.md) | Running authorized test cases and the automation report |
| [Exploratory Scan guide](./docs/exploratory-scan-implementation.md) | Quick and Deep workflows, setup, architecture, domain rules, and report interpretation |
| [Automation failure scenarios](./docs/automation-failure-scenarios.md) | Why recorded tests break on the next run (tabs, dialogs, dates, duplicate data, environments) and how the export handles each case |
