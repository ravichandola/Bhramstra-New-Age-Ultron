# Bhramastra documentation

Bhramastra records manual web testing sessions in a Chrome side panel. The extension captures browser actions, lets testers add checkpoints, and exports the captured steps and results. Signed-in teams share reviewed work through an optional Supabase backend and manage it in the Admin Console.

## Where to start

```mermaid
flowchart TB
  Start{"Who are you?"} --> Tester["Tester"] --> I["Install"] --> G["Side panel guide"]
  Start --> Owner["Team owner"] --> A["Admin Console"] --> S["Supabase backend"]
  Start --> Dev["Developer"] --> Ar["Architecture"] --> T["Testing and deployment"]
  Start --> Rel["Releaser"] --> R["Releasing"]
```

| If you want to | Read |
| --- | --- |
| Install the extension and companion | [Install](./install.md) |
| Record, review and run suites | [Side panel guide](./sidepanel-ui.md) |
| Review and edit test cases, on the web too | [Test cases](./test-cases.md) |
| Maintain tests: elements, blocks, data rows, healing | [Test maintenance](./test-maintenance.md) |
| Run suites and read the report | [Regression suite](./regression-suite.md) |
| Run large suites nightly on CI with shards | [Nightly regression with a CI project](./infrastructure/nightly-cloud-regression.md) |
| Design scheduled pipelines for your CI provider or private server | [Scheduled regression pipelines](./infrastructure/scheduled-regression-pipelines.md) |
| Understand why a recorded test fails on the next run | [Automation failure scenarios](./automation-failure-scenarios.md) |
| Run a Quick or Deep audit | [Exploratory Scan](./exploratory-scan-implementation.md) |
| See how the resilience passes judge a page | [Deep scan resilience](./scan-resilience.md) |
| Understand the performance metrics | [Web Vitals](./web-vitals.md) |
| Understand how the extension runs | [System architecture](./architecture.md) |
| Trace a captured action or the data model | [Data and recording collector](./data-layer-and-collector.md) |
| Understand difficult controls, capture gaps and replay | [Recorder capture and replay](./recorder-capture-and-replay.md) |
| Work on the companion or its installer | [Companion and installer](./companion.md) |
| Understand companion architecture, performance and future improvements | [The Bhramastra Companion](./infrastructure/companion-complete-guide.md) |
| Publish a version | [Releasing](./releasing.md), [store listing](./store/listing.md), [permissions](./store/permissions.md) |
| Know what data is handled | [Privacy policy](./privacy-policy.md) |
| Samajhna ki database local aur production mein kaise alag hai, migrations kaise lagti hain | [Database: local aur production](./infrastructure/database-local-and-production.md) |
| Set up sign-in | [Sign-in](./sign-in.md) |
| Inspect security control evidence, release gates and incident runbooks | [Security controls](./security-controls.md) |
| See what a team shares | [Supabase backend](./supabase-backend.md) |
| Run or host the Admin Console | [Admin Console](./admin-console.md) |
| Run tests from the Admin Console | [Running tests from the console](./web-runs-design.md) |
| Connect Jira or AI tools (MCP) | [Connectors](./connectors-design.md) |
| Plan or build the API Workbench | [API Workbench](./Workbench/README.md) |
| Plan the shared browser pieces (debugger broker, capture, page hooks, step replay, session export), beside the Workbench | [Browser platform](./BrowserPlatform/README.md) |
| Plan security testing of web apps and APIs, built on the Workbench (design) | [Security testing](./Security/README.md) |
| Plan Vaayu: narrated recordings to reviewed rules to tests | [Vaayu integration plan](./Vaayu/README.md) |
| Check data in a table or grid (design) | [Table and grid data checks](./plans/2026-12-18-table-data-checks.md) |
| Long recordings and test cases (design) | [Long recordings without hard walls](./plans/2026-12-18-long-recordings.md) |
| Check what a PDF contains (design) | [PDF checks](./plans/2026-12-18-pdf-checks.md) |
| Record every click on custom controls (design) | [Never lose a click](./plans/2026-12-18-never-lose-a-click.md) |
| Record and replay drawing, drag and zoom on a canvas or chart (design) | [Canvas gestures](./plans/2026-12-18-canvas-gestures.md), [Recorder capture and replay](./recorder-capture-and-replay.md#canvas-chart-and-pointer-surface-gestures) |
| How the side panel hears about runs asked for in the console, without polling (design) | [Web run push](./plans/2026-12-20-web-run-push.md), [Running tests from the Admin Console](./web-runs-design.md#how-the-panel-hears-about-a-request) |
| Switch features on or off per person | [Feature access](./feature-access.md) |
| Build, test, read CI | [Testing and deployment](./testing-and-deployment.md), [Testing](./testing.md) |
| Build a feature with Claude Code (workflow, agents, `pnpm verify`) | [Agentic workflow](./agentic-workflow.md) |
| Build a feature with Codex (skill, roles, differences from Claude) | [Codex workflow](./codex-workflow.md) |
| Change the look of the UI | [Theme and design tokens](./theming-and-design-tokens.md), [UX rules](./ux-rules.md) |

## Repository map

```mermaid
flowchart LR
  WXT["WXT configuration"] --> Runtime["Extension entrypoints"]
  Runtime --> Panel["React side panel"]
  Runtime --> Worker["Background service worker"]
  Runtime --> Content["Page content script"]
  Panel --> Services["State, services, and storage"]
  Worker --> Content
  Content --> Helpers["Locator and step helpers"]
  Tests["Vitest and Playwright"] --> Panel
  Tests --> Runtime
```

| Path | Responsibility |
| --- | --- |
| [web](../web) | Admin Console web app |
| [packages/ui](../packages/ui) | Components and colour tokens shared by the panel and the console |
| [server/install](../server/install), [packaging](../packaging), [scripts/installer](../scripts/installer) | Companion installer, install scripts and package builder |
| [scripts/store](../scripts/store) | Chrome Web Store package and checks |
| [supabase](../supabase) | Database migrations, Edge Functions (`send-invites`, `ci-suites`, `purge-storage`), local stack config and database tests |
| [src/backend](../src/backend) and [src/auth](../src/auth) | Supabase client, sign-in, workspaces and team sync |
| [scripts/start.mjs](../scripts/start.mjs) | `pnpm start`: local database, extension and Admin Console together |
| [e2e-backend](../e2e-backend) | Playwright tests for sign-in, workspaces, the Admin Console and access rules |
| [src/entrypoints](../src/entrypoints) | WXT entrypoints for the side panel, background worker, and page content script |
| [src/features](../src/features) | Side panel screens: record, review, export, repository, regression, scan, metrics, sign-in |
| [src/testcase](../src/testcase), [src/regression](../src/regression), [src/blocks](../src/blocks), [src/elements](../src/elements) | Test case model, suite building, reusable blocks and shared elements |
| [src/scan](../src/scan) and [server/scan](../server/scan) | Shared audit rules, Chrome Quick runner, Playwright Deep runner, and local companion |
| [src/store](../src/store) and [src/services](../src/services) | Zustand session state, live and demo services, timer, preferences, and export generation |
| [src/types/session.ts](../src/types/session.ts) and [src/storage/db.ts](../src/storage/db.ts) | Session types and the active Dexie schema |
| [src/content](../src/content) and [src/shared](../src/shared) | Locator, action formatting, and URL helpers |
| [src/styles](../src/styles) and [public/icons](../public/icons) | Panel CSS and Chrome toolbar assets |
| [e2e](../e2e) and tests under `src/` | Active Playwright and Vitest suites |
| [tests/functional-regression](../tests/functional-regression) | Functional suite, run on demand with `pnpm test:functional` (see [Testing](./testing.md)) |
| [wxt.config.ts](../wxt.config.ts) and [package.json](../package.json) | Extension manifest configuration, build tooling, and commands |

## Technology

WXT and Vite build the Manifest V3 extension. The side panel uses React, TypeScript, Tailwind CSS, Radix UI, and Zustand. Dexie stores session data in IndexedDB. Chrome local storage holds preferences and the worker’s capture state. The team backend uses Supabase: Auth, Postgres with row-level security, Storage, Realtime and Edge Functions. The test stack uses Vitest, React Testing Library, PGlite and Playwright. The [lockfile](../pnpm-lock.yaml) records the resolved package versions.
