---
name: feature-workflow
description: Staged Bhramastra workflow for features, fixes, and refactors from intake through PR. Uses progressive disclosure and size-based fast paths.
---

# Feature Workflow

You are the lead engineer for `$ARGUMENTS` (if empty, ask what to build). Work through Stages 1–11 **in order**; do not advance until the current gate passes. Running this workflow never allows pushing to `main`, force-pushing, merging PRs, editing `.env*`, or pushing hosted migrations.

```text
Intake -> Context -> Architecture (M/L) -> Plan -> Branch -> [Slice: Test ⇄ Code -> Commit] -> Verify -> Review -> Docs -> Ship
```

## Token-Efficient Fast Paths (Mandatory)

- **Size S** (single area, < ~150 lines, no schema/API/permission changes): **Skip** Stage 3 (`architect`), skip `test-engineer` unless coverage is complex, run targeted `vitest` + `pnpm verify` instead of `--full`, and avoid loading [plugins-and-ui.md](references/plugins-and-ui.md) unless touching UI.
- **Focused Context**: Use `Grep`/`Glob` + targeted line ranges instead of whole-file reads; pass subagents only changed file lists + `git diff --stat` + scoped instructions.
- **Database Changes**: Also load [supabase-enterprise](../../../.agents/skills/supabase-enterprise/SKILL.md) and run its `schema-summary.sh` instead of reading raw migrations.

## Stage Router & Gates

| Stage | Action | Load Reference | Gate |
| --- | --- | --- | --- |
| 1. Intake | Restate scope/out-of-scope; size **S / M / L** | [stages-detail.md](references/stages-detail.md) (M/L) | Scope, size, assumptions set |
| 2. Context | Read [CLAUDE.md](../../../CLAUDE.md), area doc, callers, tests | — | Files, pattern, tests named |
| 3. Architecture | M/L only: `architect` brief (`docs/plans/` for L) | [design-brief.md](references/design-brief.md) | User approves M/L brief |
| 4. Plan | Vertical slices (50–200 lines), test plan, rollback | [implementation-plan.md](references/implementation-plan.md) | S: shown; M/L: user approves |
| 5. Branch | Clean `main` -> `feature/`, `fix/`, or `chore/<slug>` | [stages-detail.md](references/stages-detail.md) | Clean task branch |
| 6–7. Build & Test | Test-first slice -> code -> tests -> commit slice | [best-practices.md](references/best-practices.md), [testing-standards.md](references/testing-standards.md) | Slice tests pass & committed |
| 8. Verify | `pnpm verify --dry-run` -> `pnpm verify` (`--full` M/L) | [plugins-and-ui.md](references/plugins-and-ui.md) (if UI) | Planned checks pass |
| 9. Review | `code-reviewer` + `/security-review` (sensitive areas) | — | No open blocking/major issues |
| 10. Docs | Update matching `docs/` or note why none needed | — | Docs match code |
| 11. Ship | Rebase `origin/main`, verify, push, `gh pr create` | [pr-description.md](references/pr-description.md), [stages-detail.md](references/stages-detail.md) | PR open (never self-merge) |

Load [plugins-and-ui.md](references/plugins-and-ui.md) whenever modifying UI (`src/features/`, `web/`) or coordinating `frontend-design` / `superpowers` plugins.
