# UX rules for the side panel

The panel is narrow and always next to the app being tested, so it has to be quiet. These rules apply to every tab.

1. **About one screen.** A tab shows what the person is doing now. Everything else is a one-line section with a count, and only one section is open at a time (`AccordionSection`). Opening one folds the others.
2. **A control that shows something also hides it.** Any button that reveals a state (a section, a list, details, "show all") is a toggle: pressing it again hides what it showed. It carries `aria-expanded`, and its label flips (Show steps / Hide steps, Show all / Show fewer). Exceptions are controls that are not reveals: tabs and segmented switches (one must always be selected), navigation ("Review test case"), and actions that commit something (Start, Stop, Authorize, Delete).
3. **One main action per view.** One primary button, soft shadow, nothing else competes with it. After Stop it is "Review test case"; setting up another recording is folded under "Record again".
4. **One place for messages.** Problems that block work are the banner under the header (dismissible, outside the scroll area). Everything transient is a toast above the bottom bar. A warning is one line until opened. Toasts keep at most three at once and a newer message never pushes out an unread error (with three errors showing, a non-error message is not shown); a toast waits while it is hovered or focused, and its Dismiss button is a 32 px target. A confirm dialog says "This cannot be undone" only when it is a danger confirm; set `note` to change or hide that line.
5. **Shared pieces only.** `Button` (primary / ghost / danger; 52, 44, 40, 36 px), `EmptyState`, `PAGE_TITLE` / `PAGE_SUBTITLE`, `AccordionSection`. No page-local copies.
6. **Show only what exists.** No empty sections with a zero: before anything is recorded the Record tab is the setup and one button.
7. **The journey is always visible.** The Set up / Record / Review / Export bar sits under the header on Record, Review and Export, and each step is one tap.
8. **Tokens and shared components from `packages/ui`.** New UI in the side panel and the Admin Console uses the components and tokens from `packages/ui` (`@bhramastra/ui`). Colours live only in `packages/ui/src/tokens.css`: use `var(--token)` or a theme class (`bg-card`, `text-muted`, `border-line`, `text-danger`), never a hex value, `rgb()`/`hsl()` or an arbitrary class like `bg-[#123456]`. A new colour is a new token in `tokens.css`, defined for all four themes. `pnpm lint:design` enforces this in CI; see [Testing](./testing.md#design-guardrails).

## Known gaps

- Many small icon, chip and row buttons do not use the shared `Button` yet; move them when their screen is touched. Interactive areas should be about 44 px.
- A slow or stuck sign-in check shows a progress state with no timeout or retry.
