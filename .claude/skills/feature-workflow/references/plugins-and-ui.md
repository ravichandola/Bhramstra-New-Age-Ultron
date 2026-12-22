# Plugin Coordination & UI Rules (`feature-workflow`)

Load this reference only when building/changing UI (`src/features/`, `web/`) or when `superpowers` / `frontend-design` plugins interact with a stage.

## `frontend-design`
Use `frontend-design:frontend-design` when building or reshaping UI (`src/features/` or `web/`). Decide layout in Stage 4 (new UI/redesign) and refine in Stage 6 (small fixes need Stage 6 only). Repository rules override plugin defaults:
- Colours only from `packages/ui/src/tokens.css` (`var(--token)` or theme classes) across all four themes. Do not invent custom fonts, palettes, or brand styles.
- Reuse `Button`, `EmptyState`, `AccordionSection`, and `@bhramastra/ui` components; never copy locally.
- Follow [docs/ux-rules.md](../../../../docs/ux-rules.md) and run `pnpm lint:design` in Stage 8.

## `superpowers`
- Never replace Stages 1–4 with `superpowers:brainstorming`, `writing-plans`, or `executing-plans`; you may use them *inside* a stage if the stage gate is still met.
- `test-driven-development` and `verification-before-completion` align with Stages 6–8.
- Stage 9 requires `code-reviewer` (`requesting-code-review` does not replace it).
- Stage 5 uses `git switch -c` (worktrees only when requested or isolating unrelated local edits).
- Stage 11 ends with an open PR—never merge locally/remotely or discard work (`CLAUDE.md` reserves merging for the user).
- If this workflow and a plugin skill conflict, follow this workflow and state so explicitly.
