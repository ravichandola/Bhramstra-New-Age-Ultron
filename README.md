# Bhramastra — Chrome Side Panel UI

Bhramastra is a Manifest V3 Chrome Side Panel extension for recording web user sessions (actions, timings, checkpoints, and capture gaps), inspecting live metrics, and exporting session data as JSON or CSV.

## Tech Stack

- **Framework**: React 18 + TypeScript (`strict`), built with Vite via [WXT](https://wxt.dev/)
- **Styling**: Tailwind CSS v4 with CSS-variable design tokens (`dark`, `light`, `reading`, `matrix`)
- **UI & Icons**: Radix UI (`Select`, `Collapsible`, `DropdownMenu`), `lucide-react`
- **State & Storage**: Zustand, `chrome.storage.local` (theme & last target), Dexie / IndexedDB (sessions, actions, checkpoints)
- **Bundled Fonts**: Inter, Source Serif 4, JetBrains Mono (`@fontsource/*`, local MV3-safe assets)
- **Testing**: Vitest + React Testing Library, Playwright (Chromium extension E2E)

## Setup & Build

```bash
pnpm install
pnpm build
```

`pnpm build` runs `wxt prepare`, strict TypeScript typechecking (`tsc --noEmit`), and outputs the unpacked MV3 Chrome extension to `.output/chrome-mv3` (and mirrors it to `dist/`).

## Load Unpacked Extension in Chrome

1. Run `pnpm build`.
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select `.output/chrome-mv3` (or `dist/`).
5. Click the **Bhramastra** extension icon in the Chrome toolbar to open the side panel.

## Tests & Verification

Run unit and React Testing Library tests:

```bash
pnpm test
```

Run the Playwright happy-path E2E test against the built extension (at `360px` and `420px` widths across all 4 themes):

```bash
pnpm build && pnpm test:e2e
```

## Documentation

Full architecture, UI specifications, theming tokens, data layer, and testing guides live in [`docs/`](./docs/README.md).

