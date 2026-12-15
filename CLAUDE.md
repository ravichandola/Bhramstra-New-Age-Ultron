# Bhramastra: guide for Claude

Bhramastra is a Chrome MV3 extension (WXT, React, Zustand, Dexie) for recording and reviewing manual web testing,
with an optional Node companion (`server/`), a Supabase team backend (`supabase/`) and a React Admin Console (`web/`).
Start with [System architecture](docs/architecture.md); the [documentation index](docs/README.md) lists the rest.

## How to build anything here

Every feature, fix or refactor that changes code goes through the **feature workflow**:
`/feature-workflow <what to build>`. It runs these stages in order, and each one has a gate:

1. Intake and sizing, 2. Context, 3. Architecture, 4. Plan, 5. Branch, 6. Implement, 7. Unit tests,
8. Verify, 9. Review, 10. Docs, 11. Ship (push and open a pull request).

The full instructions are in [the skill](.claude/skills/feature-workflow/SKILL.md), and the reasoning behind them is in
[Agentic workflow](docs/agentic-workflow.md). Three subagents help: `architect` (design, read-only),
`test-engineer` (unit tests) and `code-reviewer` (independent review, read-only).

## Commands

| Command | Use |
| --- | --- |
| `pnpm verify` | Runs the checks the changed files need, and names changed code with no unit test |
| `pnpm verify --full` | Every check CI runs: workflow lint, design lint, typecheck, tests, both builds |
| `pnpm test` / `pnpm exec vitest run <path>` | Unit tests (Vitest, jsdom by default) / one file or folder |
| `pnpm typecheck` | Extension, console and server types |
| `pnpm lint:design` | No new hard-coded colours outside `packages/ui` |
| `pnpm lint:workflow` | Agents, skills and this file are valid |
| `pnpm test:e2e`, `pnpm test:e2e:backend` | Browser tests; the second needs Docker ([Testing](docs/testing.md)) |

## Rules that are easy to break

- **Layers in the Admin Console.** `web/src` is layered (domain, application, infrastructure, features, app).
  `web/src/__tests__/architecture.test.ts` fails on an import across the wrong boundary. Read it before adding a file.
- **Colours only from tokens.** Use `var(--token)` or theme classes; a new colour is a token in
  `packages/ui/src/tokens.css` for all four themes. See [UX rules](docs/ux-rules.md).
- **Shared UI pieces.** `Button`, `EmptyState`, `AccordionSection` and the rest of `@bhramastra/ui`, never local copies.
- **Database changes are migrations.** A new file in `supabase/migrations/` (timestamped, never edit a merged one),
  with row-level security, and tests in `supabase/tests/` that run in PGlite. The PR says it must be applied before merging.
- **Feature access hides, it does not protect.** Access rules live in the database. See [Feature access](docs/feature-access.md).
- **MV3 service worker.** `background.ts` can be stopped at any moment: keep state in storage, not in module variables.
- **Secrets.** Never read, print or commit `.env` or `.env.*` (only `.env.example`). Never put tokens in code or logs.

## Conventions

- TypeScript strict; no `any` without a comment saying why. Small pure functions, exported where tests need them.
- Tests sit next to the code as `name.test.ts(x)` or in a sibling `__tests__/`. Node-only tests start with
  `// @vitest-environment node`.
- Docs are plain and short, for the reader who has to act on them. Update the doc for the area you change.
- Commit subjects say what changed for the user: `Area: what changed` (for example `Features: a switch for Bulk authorize`).
- Branches: `feature/<slug>`, `fix/<slug>`, `chore/<slug>`. Never commit to `main`, never force-push a shared branch,
  never merge a pull request yourself.
