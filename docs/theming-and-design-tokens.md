# Theme and design tokens

The side panel has four themes. Components use shared CSS tokens for backgrounds, text, borders, status colors, fonts, and corner radii. Theme changes apply to the whole panel through the document’s `data-theme` attribute.

## Theme selection

```mermaid
flowchart LR
  Dark["Dark"] --> Light["Light"]
  Light --> Reading["Reading"]
  Reading --> Matrix["Matrix mode"]
  Matrix --> Dark
```

The header button cycles through the themes. On startup, the panel reads the cached theme from `localStorage` before mounting React. The theme store then hydrates from Chrome local storage when available. When a user switches themes, the store applies the new attribute and persists it. [Panel startup](../src/entrypoints/sidepanel/main.tsx) · [Theme store](../src/features/theme/useThemeStore.ts) · [Storage service](../src/services/storageService.ts)

```mermaid
flowchart LR
  Button["Theme button"] --> Store["Theme store"]
  Store --> Theme["data-theme on the document"]
  Store --> Preferences["Chrome local storage and local cache"]
  Theme --> Tokens["Theme values in tokens.css"]
  Tokens --> Panel["Panel styles and logo"]
```

## Typography and logo

| Theme | Base font | Size | Line height | Logo |
| --- | --- | --- | --- | --- |
| Dark | Inter | 14px | 1.5 | Amber |
| Light | Inter | 14px | 1.5 | Cobalt |
| Reading | Source Serif 4 | 16px | 1.6 | Cobalt |
| Matrix mode | JetBrains Mono | 13px | 1.5 | Amber |

The panel bundles its fonts locally. Routes, selectors, times, and other monospace values use JetBrains Mono. The logo inside the panel follows the theme. The toolbar icon comes from the packaged extension assets. [Theme definitions](../src/features/theme/themeConfig.ts) · [Panel logo](../src/features/header/BrandLogo.tsx) · [Toolbar configuration](../wxt.config.ts)

## Token reference

| Use | Tokens | Guidance |
| --- | --- | --- |
| Backgrounds and borders | `--bg`, `--card`, `--line` | Match the surrounding panel surface and card hierarchy. |
| Text | `--text`, `--muted` | Use primary text for values and muted text for supporting labels. |
| Primary actions | `--accent`, `--accent-ink`, `--accent-text` | Use accent for fills, accent ink for text on those fills, and accent text on neutral surfaces. |
| Status | `--success`, `--warning`, `--danger` | Pair status color with a readable status label. |
| Typography and shape | `--font-ui`, `--font-mono`, `--radius-btn`, `--radius-card` | Reuse the panel’s font roles and its 12px button and 14px card radii. |
| Panel logo | `--logo-bg`, `--logo-b`, `--logo-bolt` | Keep the panel logo tied to the theme palette. |

The source values are in `packages/ui/src/tokens.css`, shared with the Admin Console. `theme.css` maps them to Tailwind utilities such as `bg-card`, `text-muted`, and `border-line`. [Theme values](../packages/ui/src/tokens.css) · [Theme mapping](../packages/ui/src/theme.css) · [Global styles](../src/styles/global.css)

## Accessibility and layout

- Text tokens keep 4.5:1 contrast in each of the four panel themes (not the Admin Console's own background and muted overrides): `--accent-text`, `--muted`, `--success`, `--warning` and `--danger` on the page, on cards and on their own 10% and 15% tints. `packages/ui/src/__tests__/contrast.test.ts` reads `tokens.css` and fails when an edit breaks this. Do not lower the opacity of small muted text; it is checked at full strength.
- The tab list supports arrow keys, Home, and End. The tab panel is labelled by the active tab.
- The stylesheet applies a visible focus outline and uses the system highlight color in forced-colors mode.
- Theme transitions and the recording pulse respect the reduced-motion preference.
- The browser suite checks representative layouts at 360px and 420px. Review both widths when changing navigation, forms, or long text.

[Bottom navigation](../src/features/header/BottomNav.tsx) · [Global styles](../src/styles/global.css) · [Theme tests](../src/features/theme/__tests__/theme.test.tsx) · [Browser spec](../e2e/happy-path.spec.ts)
