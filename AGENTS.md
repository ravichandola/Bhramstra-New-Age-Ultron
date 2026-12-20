# Bhramastra repository guidance

- For features, fixes, or refactors, use the project skill at `.agents/skills/bhramastra-feature-workflow/SKILL.md`. Follow the user's scope and higher-priority instructions.
- Start with `docs/architecture.md` and the affected area's documentation and tests. The original Claude workflow remains in `.claude/` and is not replaced.
- Use shared UI components and tokens, respect console layers, preserve local and team behavior, and keep MV3 state durable. See `CLAUDE.md` and `docs/ux-rules.md` for project conventions.
- Never read, print, or commit `.env` or credential files. Do not merge a PR, force-push a shared branch, or push to `main`.
- See `docs/codex-workflow.md` for role handoffs, validation, and differences from Claude.
