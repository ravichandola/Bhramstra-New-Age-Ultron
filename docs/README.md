# Bhramastra Documentation

Bhramastra is a Chrome Manifest V3 Side Panel extension for recording web application journeys (actions, timings, checkpoints, and capture gaps), inspecting live metrics, and exporting runnable Playwright test scripts (`.spec.ts`), JSON, and CSV.

## Documentation Index

| Document | Description |
|---|---|
| [Architecture & Data Flow](./architecture.md) | High-level MV3 architecture, module inventory, and session lifecycle sequences |
| [Side Panel UI](./sidepanel-ui.md) | Component hierarchy, state transitions, Overview/Actions/Metrics/Export features |
| [Theming & Design Tokens](./theming-and-design-tokens.md) | 4-theme token matrix, dynamic SVG brand logos, typography, and WCAG AA accessibility |
| [Data Layer & Collector](./data-layer-and-collector.md) | `SessionService` contract, Dexie IndexedDB schema, `chrome.storage.local`, and DOM collector |
| [Testing & Deployment](./testing-and-deployment.md) | WXT build pipeline, Vitest unit/RTL tests, Playwright E2E, and Chrome Load Unpacked guide |

## System Overview

```mermaid
flowchart TD
  User["QA / Product User"] --> Panel["Chrome Side Panel UI"]
  Panel --> Store["Zustand Stores (Session + Theme)"]
  Panel --> Exporters["Export Engine (.spec.ts, .json, .csv)"]
  Store --> ChromeStorage["chrome.storage.local (Theme, Last Target)"]
  Store --> Service["SessionService Interface"]
  Service --> Mock["MockSessionService"]
  Service -.->|Future Live Collector| Worker["MV3 Background Worker + Content Script"]
  Mock --> Dexie["Dexie / IndexedDB"]
```

## Technology Stack

| Layer | Technology |
|---|---|
| **Extension Runtime** | Chrome Manifest V3 (`sidePanel`, `storage`, `downloads`), WXT `0.21.5`, Vite `7` |
| **UI Framework** | React `18.3.1`, TypeScript `5.9` (`strict: true`, `verbatimModuleSyntax: true`) |
| **Styling & Tokens** | Tailwind CSS v4 (`@tailwindcss/vite`), CSS custom properties (`dark`, `light`, `reading`, `matrix`) |
| **Primitives & Icons** | Radix UI (`Select`, `Collapsible`, `DropdownMenu`), `lucide-react` |
| **State & Virtualization** | Zustand `5`, `@tanstack/react-virtual` (lists > 200 items) |
| **Persistence** | `chrome.storage.local` (theme, last target), Dexie `4` / IndexedDB (sessions, actions, checkpoints) |
| **Local Fonts (MV3-safe)** | `@fontsource/inter`, `@fontsource/source-serif-4`, `@fontsource/jetbrains-mono` |
| **Testing** | Vitest `3` + React Testing Library + `fake-indexeddb`, Playwright Chromium MV3 E2E |

## Repository Structure

```text
Bhramastra/
├── docs/                           # Architecture, UI, theming, data, and test docs
├── e2e/                            # Playwright happy-path test against built MV3 extension
├── public/icons/                   # Extension SVG + PNG icons (16, 32, 48, 128)
├── src/
│   ├── entrypoints/
│   │   ├── background.ts           # MV3 service worker opening side panel on action click
│   │   └── sidepanel/              # Side panel HTML, font imports, and root App shell
│   ├── features/                   # Feature-sliced UI components (all < 150 lines)
│   │   ├── actions/                # Filter, sort, expandable rows, >200 virtualization
│   │   ├── export/                 # Summary, .spec.ts / .json / .csv download + preview
│   │   ├── header/                 # BrandLogo, PanelHeader, HeaderMenu, TabBar
│   │   ├── metrics/                # Stat tiles, SVG ActivityChart, BreakdownTable
│   │   ├── overview/               # TargetSelector, controls, timeline, checkpoints, gaps
│   │   └── theme/                  # 4-mode theme store, toggle, and logo variant config
│   ├── services/                   # SessionService, MockSessionService, Storage, Export
│   ├── storage/                    # Dexie IndexedDB schema (plus legacy journeyStore.ts)
│   ├── store/                      # Zustand session store & segment-based timer logic
│   ├── styles/                     # CSS variable tokens & Tailwind v4 global styles
│   ├── types/                      # Strict TypeScript domain models
│   ├── background/                 # Collector service worker (QA-101..108 backend module)
│   ├── content/                    # DOM recorder, locator resolution, PerfObservers
│   ├── exporters/                  # Legacy Markdown, JSON, and Playwright exporters
│   └── shared/                     # Shared collector types & URL sanitization helpers
├── tests/                          # Legacy QA-101..108 Playwright fixture & spec suite
├── wxt.config.ts                   # WXT MV3 manifest, icons, side_panel, Tailwind plugin
├── vitest.config.ts                # Vitest + jsdom configuration
└── playwright.config.ts            # Playwright E2E configuration pointing to ./e2e
```
