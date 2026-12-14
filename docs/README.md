# Bhramastra documentation

Bhramastra records manual web testing sessions in a Chrome side panel. The extension captures browser actions, lets testers add checkpoints, and exports the captured steps and results. Signed-in teams share reviewed work through an optional Supabase backend and manage it in the Admin Console.

## Where to start

| If you want to | Read |
| --- | --- |
| Build, install, or verify the extension | [Testing and deployment](./testing-and-deployment.md) |
| Record a session and export it | [Side panel guide](./sidepanel-ui.md) |
| Understand how the extension runs | [System architecture](./architecture.md) |
| Trace a captured action or change the data model | [Data and recording collector](./data-layer-and-collector.md) |
| Change the side panel’s theme or styling | [Theme and design tokens](./theming-and-design-tokens.md) |
| Run a Quick or Deep audit and interpret its results | [Exploratory Scan guide](./exploratory-scan-implementation.md) |
| Run all authorized test cases and read the report | [Regression suite plan](./regression-suite-plan.md) |
| Plan the web editor and extension handoff for test cases | [Test Case Management epic](./test-case-management-epic.md) |
| Understand why a recorded test fails on the next run, and what the export does about it | [Automation failure scenarios](./automation-failure-scenarios.md) |
| Set up sign-in for the extension | [Sign-in](./sign-in.md) |
| Run the unit and backend end-to-end tests, or read what CI runs | [Testing](./testing.md) |
| See what a team shares and how sync and review work | [Supabase backend](./supabase-backend-plan.md) |
| Run or host the Admin Console, and turn on invite emails | [Admin Console](./admin-console.md) |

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
| [admin](../admin) | Admin Console web app |
| [supabase](../supabase) | Database migrations, Edge Functions (`send-invites`, `ci-suites`, `purge-storage`), local stack config and database tests |
| [src/backend](../src/backend) and [src/auth](../src/auth) | Supabase client, sign-in, workspaces and team sync |
| [scripts/start.mjs](../scripts/start.mjs) | `pnpm start`: local database, extension and Admin Console together |
| [e2e-backend](../e2e-backend) | Playwright tests for sign-in, workspaces, the Admin Console and access rules |
| [src/entrypoints](../src/entrypoints) | WXT entrypoints for the side panel, background worker, and page content script |
| [src/features](../src/features) | Overview, Actions, Metrics, Export, Scan, header, and theme features |
| [src/scan](../src/scan) and [server/scan](../server/scan) | Shared audit rules, Chrome Quick runner, Playwright Deep runner, and local companion |
| [src/store](../src/store) and [src/services](../src/services) | Zustand session state, live and demo services, timer, preferences, and export generation |
| [src/types/session.ts](../src/types/session.ts) and [src/storage/db.ts](../src/storage/db.ts) | Session types and the active Dexie schema |
| [src/content](../src/content) and [src/shared](../src/shared) | Locator, action formatting, and URL helpers. These folders also contain code from the earlier collector. |
| [src/styles](../src/styles) and [public/icons](../public/icons) | Theme tokens, panel CSS, and Chrome toolbar assets |
| [e2e](../e2e) and tests under `src/` | Active Playwright and Vitest suites |
| [src/background/worker.ts](../src/background/worker.ts), [src/content/recorder.ts](../src/content/recorder.ts), [src/storage/journeyStore.ts](../src/storage/journeyStore.ts), [src/exporters](../src/exporters), and [tests](../tests) | Earlier collector, its separate storage and export code, and reference tests |
| [wxt.config.ts](../wxt.config.ts) and [package.json](../package.json) | Extension manifest configuration, build tooling, and commands |

## Technology

WXT and Vite build the Manifest V3 extension. The side panel uses React, TypeScript, Tailwind CSS, Radix UI, and Zustand. Dexie stores session data in IndexedDB. Chrome local storage holds preferences and the worker’s capture state. The team backend uses Supabase: Auth, Postgres with row-level security, Storage, Realtime and Edge Functions. The test stack uses Vitest, React Testing Library, PGlite and Playwright. The [lockfile](../pnpm-lock.yaml) records the resolved package versions.
