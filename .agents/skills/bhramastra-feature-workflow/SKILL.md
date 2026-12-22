---
name: bhramastra-feature-workflow
description: Plan, implement, verify and review a Bhramastra feature, fix or refactor using the repository's staged workflow. Use for code changes in this repository.
---

# Bhramastra feature workflow for Codex

Use this workflow for authorized code changes. The user request, session instructions and sandbox permissions take precedence. Preserve the existing Claude workflow under `.claude/`; do not edit it as part of normal product work. Keep the user informed of progress and make assumptions explicit.

**Token discipline:** For Size S changes, skip `architect` and `test_engineer` subagents, read only targeted line ranges, pass subagents scoped diffs/file lists rather than full dumps, and for DB work use `supabase-enterprise` (`schema-summary.sh`) instead of scanning all migrations.

## Stages and handoffs

1. **Intake and size.** Restate the goal, scope and assumptions. Use S for a small one-area change without schema, API or permission changes; M for several files or areas; L for schema, RLS, auth, security, companion protocol, Edge Functions or substantial work. Clarify only when a missing answer blocks a consequential decision.
2. **Context.** Read `docs/architecture.md`, relevant area docs, existing implementation, callers and tests. Follow the project's established patterns. For console changes, inspect `web/src/__tests__/architecture.test.ts`; for database changes, inspect current migrations and policy tests.
3. **Architecture (M/L).** Delegate to the `architect` role when subagents are available and permitted. Provide the goal, size, context and constraints. Independently check its claims. Otherwise write the brief yourself and disclose that no separate architect reviewed it. Use `.claude/skills/feature-workflow/references/design-brief.md`; for L work save the brief in `docs/plans/` when appropriate.
4. **Plan.** Describe small vertical slices, affected files, behavior, tests, risks and rollback. Use `.claude/skills/feature-workflow/references/implementation-plan.md`. Communicate M/L design decisions and the plan; obtain approval when explicitly required by the user or governing instructions, and otherwise continue within the authorized scope. Reassess if scope, data or security assumptions change.
5. **Branch.** Inspect branch and worktree first. Preserve unrelated changes. Use an existing task branch or an isolated branch/worktree when needed; do not reset, stash or switch over someone else's work. Branch, commit, push and PR actions require authorization under the current request and environment.
6. **Implement.** Work in reviewable vertical slices, using the existing patterns and `.claude/skills/feature-workflow/references/best-practices.md`. Never edit an already merged migration; add a new one with applicable RLS tests. Validate untrusted input and avoid exposing secrets.
7. **Test each slice.** Read existing tests first. Use test-first development where the behavior warrants it. Add meaningful deterministic coverage following `.claude/skills/feature-workflow/references/testing-standards.md`; do not replace existing tests or weaken assertions. Delegate substantial test work to `test_engineer` when allowed and helpful; otherwise perform it directly. Do not add redundant tests for trivial, reversible changes. Record the commands and results. Commit slices only when authorized.
8. **Verify.** Run `pnpm verify --dry-run` and `pnpm verify`; for M/L changes run `pnpm verify --full` when applicable and feasible. Include the relevant unit, type, build, design, database and browser checks. Explain changed source files reported without adjacent tests, failures, and checks that cannot run; never report an unrun or interrupted check as passed.
9. **Review.** Hand the request, plan, diff and test results to `code_reviewer` when an independent subagent is available and permitted. Verify findings and address blocking or major issues, then rerun affected checks. If independent review is unavailable, do a self-review and label it as such. For sensitive changes use an available security-review capability or perform a scoped review and report its limits; `/security-review` is not assumed installed.
10. **Docs.** Update the relevant user or developer documentation, or explain why no update is needed. Use the existing source documents rather than duplicate project rules.
11. **Ship when authorized.** Refresh the base safely, rerun verification affected by changes, push the task branch and open a PR using `.claude/skills/feature-workflow/references/pr-description.md` and the repository PR template. Report the PR, changes, test evidence and gaps. Never push to `main`, force-push a shared branch, merge a PR, edit `.env` files, or apply hosted migrations as part of this workflow.

See `docs/codex-workflow.md` for role boundaries and Claude-to-Codex differences. Do not use Claude-specific attribution in a Codex PR.
