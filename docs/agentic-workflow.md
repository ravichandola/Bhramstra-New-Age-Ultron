# Agentic workflow

How Claude Code builds a change in this repository, from the first question to an open pull request. It is written
for developers who work with Claude here, and for anyone who wants to change the workflow itself.

## Use it

In Claude Code, from the repository root:

```text
/feature-workflow Add a "Duplicate" action to test cases in the Review tab
```

Claude sizes the request, reads the code, designs, plans, and **stops for your approval** before writing code on
medium and large changes. Then it builds in small tested slices, verifies, has the change reviewed, updates the docs,
pushes a branch and opens a pull request. It never merges, never pushes to `main` and never force-pushes.

You can also ask in plain words ("build …", "fix …"); `CLAUDE.md` tells Claude to use the workflow for any code change.

## The stages

```mermaid
flowchart LR
  I["1 Intake and size"] --> C["2 Context"] --> A["3 Architecture<br/>(M, L)"] --> P["4 Plan"]
  P -->|"approved"| B["5 Branch"] --> S["6–7 Slice:<br/>test, code, commit"]
  S -->|"next slice"| S
  S --> V["8 Verify"] --> R["9 Review"] --> D["10 Docs"] --> SH["11 Push and PR"]
  R -->|"findings"| S
```

| Stage | What happens | Gate |
| --- | --- | --- |
| 1 Intake | Restate the request, size it S, M or L, ask only questions that change the design | Scope and assumptions written down |
| 2 Context | Read the docs, the code, its tests, and the closest existing feature | Files, pattern and existing tests named |
| 3 Architecture | `architect` writes a design brief: approach, alternatives, data, failure modes, security, tests, rollback | **You approve** (M, L) |
| 4 Plan | Vertical slices, each with files, behaviour and its unit tests; test plan; risks | **You approve** (M, L); shown for S |
| 5 Branch | Fresh `main`, new `feature/…`, `fix/…` or `chore/…` branch | Clean branch |
| 6–7 Implement and test | Per slice: failing test, code, more tests, commit | Slice tests pass, slice committed |
| 8 Verify | `pnpm verify` runs the checks the change needs | All green |
| 9 Review | `code-reviewer` reviews the diff; `/security-review` for sensitive areas | No open blocking or major findings |
| 10 Docs | Update the guide for the area | Docs match code |
| 11 Ship | Rebase, verify, push, `gh pr create` with the template | PR open, testing reported honestly |

**Sizes.** S is one area and under about 150 lines with no schema, API or permission change. L is anything with a
schema or RLS change, a new Edge Function, the companion protocol, auth or security, or over about 600 lines.
M is everything in between. Large design briefs are kept in [`docs/plans/`](./plans/README.md).

## The pieces

| File | What it is |
| --- | --- |
| [`CLAUDE.md`](../CLAUDE.md) | Loaded in every session: commands, rules that are easy to break, conventions |
| [`.claude/skills/feature-workflow/SKILL.md`](../.claude/skills/feature-workflow/SKILL.md) | The workflow, stage by stage |
| [`references/design-brief.md`](../.claude/skills/feature-workflow/references/design-brief.md) | Template for the architecture stage |
| [`references/implementation-plan.md`](../.claude/skills/feature-workflow/references/implementation-plan.md) | Template and slicing rules for the plan |
| [`references/best-practices.md`](../.claude/skills/feature-workflow/references/best-practices.md) | Engineering rules, used while coding and reviewing |
| [`references/testing-standards.md`](../.claude/skills/feature-workflow/references/testing-standards.md) | Where unit tests go, what they cover, how they are written |
| [`references/pr-description.md`](../.claude/skills/feature-workflow/references/pr-description.md) | How the pull request is written |
| [`.claude/agents/architect.md`](../.claude/agents/architect.md) | Subagent: design brief. Read-only, Opus |
| [`.claude/agents/test-engineer.md`](../.claude/agents/test-engineer.md) | Subagent: writes and runs unit tests, never changes production code. Sonnet |
| [`.claude/agents/code-reviewer.md`](../.claude/agents/code-reviewer.md) | Subagent: independent review with severities. Read-only, Opus |
| [`.claude/settings.json`](../.claude/settings.json) | Allows the routine checks without prompts; blocks `.env` files, force-push, push to `main`, `gh pr merge` and `supabase db push` |
| [`.github/pull_request_template.md`](../.github/pull_request_template.md) | PR sections and checklist, for people and Claude |

Subagents each start with a fresh context. The architect and reviewer cannot edit, so a design or a review cannot
quietly change code. The test engineer cannot change production code, so a bug it finds is reported, not hidden.

## `pnpm verify`

`scripts/agentic/verify.mjs` looks at the files changed against `origin/main` (committed, uncommitted and new),
picks the checks they need, and runs them fastest first, stopping at the first failure.

| Changed | Checks |
| --- | --- |
| `docs/`, `*.md`, `.github/` | None |
| `.claude/`, `CLAUDE.md` | Workflow lint |
| `src/` | Design lint, typecheck, unit tests, extension build |
| `web/` | Design lint (for `web/src`), typecheck, unit tests, Admin Console build |
| `src/shared/`, `packages/`, `package.json`, lockfile | Both builds as well |
| `server/`, `supabase/`, `scripts/`, anything else | Typecheck, unit tests |

It then lists changed source files with no unit test next to them (`x.test.ts` beside the file or in
`__tests__/`, or a test with the same name changed in the branch). This is a prompt, not proof:
a file can be covered by a test with another name, which the PR then says.

| Option | Does |
| --- | --- |
| `--dry-run` | Shows the plan and the untested files; runs nothing |
| `--full` | Every check, as CI runs them |
| `--base <ref>` | Compares with another branch or commit |
| `--strict-tests` | Fails when a changed source file has no test |

## `pnpm lint:workflow`

`scripts/agentic/check-workflow.mjs` checks the workflow files so a mistake fails CI instead of failing quietly in
a session: frontmatter parses, `name` matches the file or folder, `description` is there and under 1024
characters, agent tools and models are known, and every relative link in agents, skills and `CLAUDE.md` exists.
Its tests (`scripts/agentic/check-workflow.test.ts`) also run it on this repository, so `pnpm test` in CI catches
a broken workflow file.

## Change the workflow

- Edit the stage in `SKILL.md`, or the reference it points to; keep each rule in one place.
- A new subagent is a Markdown file in `.claude/agents/` with `name`, `description` (when to use it), `tools`
  (the fewest that do the job) and `model`.
- Run `pnpm lint:workflow` and `pnpm exec vitest run scripts/agentic`.
- Rules that apply to all work, not only this workflow, belong in `CLAUDE.md`.
