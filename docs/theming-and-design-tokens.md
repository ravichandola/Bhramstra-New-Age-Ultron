# Theming, Brand Logos & Accessibility

All visual styling in Bhramastra is driven by CSS custom properties defined in [tokens.css](../src/styles/tokens.css) and mapped into Tailwind CSS v4 utilities via `@theme` in [global.css](../src/styles/global.css). Zero hex color literals exist inside `.tsx` components.

## Theme Cycling Flow

```mermaid
flowchart LR
  Dark["Dark (Moon) · Amber Logo"] --> Light["Light (Sun) · Cobalt Logo"]
  Light --> Reading["Reading (BookOpen) · Cobalt Logo"]
  Reading --> Matrix["Matrix mode (Terminal) · Amber Logo"]
  Matrix --> Dark
```

- Controlled by a single header button (`ThemeToggleButton.tsx`).
- Applied via `data-theme` on `document.documentElement` (`dark` | `light` | `reading` | `matrix`).
- Persisted asynchronously in `chrome.storage.local` (`bhramastra:theme`) and mirrored to `localStorage` so `main.tsx` applies the saved theme before the first React render without an inline HTML script (MV3 CSP safe).

## Design Token Matrix

| CSS Token | Dark (`dark`) | Light (`light`) | Reading (`reading`) | Matrix (`matrix`) |
|---|---|---|---|---|
| `--bg` | `#0E1016` | `#F6F7FB` | `#F3EAD7` | `#020B05` |
| `--card` | `#151821` | `#FFFFFF` | `#FBF5E6` | `#06150B` |
| `--line` | `#262B38` | `#DDE1EC` | `#DCCFB2` | `#0F3A1E` |
| `--text` | `#EEF0F6` | `#151823` | `#33291C` | `#B8F5CC` |
| `--muted` | `#9AA1B4` | `#5B6479` | `#6E5F48` | `#6FB488` |
| `--accent` | `#6F5CF0` | `#5B48E0` | `#7A4E2D` | `#19E27A` |
| `--accent-ink` | `#FFFFFF` | `#FFFFFF` | `#FFF8EA` | `#00170A` |
| `--accent-text` | `#A599FF` | `#5B48E0` | `#7A4E2D` | `#19E27A` |
| `--danger` | `#F27B73` | `#B42318` | `#9B2C1F` | `#FF7A7A` |
| `--success` | `#34D399` | `#047857` | `#276749` | `#19E27A` |
| `--warning` | `#FBBF24` | `#B45309` | `#92400E` | `#FACC15` |
| `--logo-bg` | `#F5A524` | `#3552C2` | `#3552C2` | `#F5A524` |
| `--logo-b` | `#14205C` | `#FFFFFF` | `#FFFFFF` | `#14205C` |
| `--logo-bolt` | `#FFFFFF` | `#FFC83D` | `#FFC83D` | `#FFFFFF` |

> **Why `--accent-text`?** In Dark mode, `#6F5CF0` on `#151821` has a contrast ratio of `3.77:1` (suitable for large UI fills and borders, below `4.5:1` for small text). Introducing `--accent-text` (`#A599FF` in Dark, `> 7:1`) ensures every text pairing meets **WCAG AA >= 4.5:1** across all four themes.

## Typography & Radii

| Mode | UI Font (`--font-ui`) | Base Size | Line Height | `color-scheme` |
|---|---|---|---|---|
| **Dark** | `Inter` (bundled) | `14px` | `1.5` | `dark` |
| **Light** | `Inter` (bundled) | `14px` | `1.5` | `light` |
| **Reading** | `Source Serif 4` (bundled) | `16px` | `1.6` | `light` |
| **Matrix mode** | `JetBrains Mono` (bundled) | `13px` | `1.5` | `dark` |

- Monospace elements (timers, origins, routes, selectors, counts) use `JetBrains Mono`.
- Buttons use `12px` radius (`--radius-btn`) and `min-h-[44px]` touch targets; cards use `14px` radius (`--radius-card`).

## Motion & Accessibility

- **Reduced Motion**: Transitions apply `250ms ease` strictly to `background-color`, `color`, and `border-color` (`.theme-surface`), and are disabled entirely under `@media (prefers-reduced-motion: reduce)`. The recording status dot pulses only inside `@media (prefers-reduced-motion: no-preference)`.
- **Focus Visibility**: Global `:focus-visible` rule applies a `2px solid var(--accent)` outline with `2px` offset, falling back to system `Highlight` in `@media (forced-colors: active)`.
- **Semantics & Keyboard**: Native `<button>`, `<label>`, `<select>`, `<input>`, `<table>` with `scope="row"`, `role="tablist"`/`role="tab"`/`role="tabpanel"`, `role="status"`/`role="alert"` live regions, and `aria-label` on icon-only controls (`HeaderMenu`, `BrandLogo`). No emoji are used anywhere in the UI.
