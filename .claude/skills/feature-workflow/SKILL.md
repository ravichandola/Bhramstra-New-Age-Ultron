---
name: feature-workflow
description: End-to-end workflow for building any feature, fix or refactor in Bhramastra, from first question to an open pull request. Sizes the work, gathers context, designs like an architect, plans test-first slices, implements, covers with unit tests, verifies, reviews, documents, pushes and opens a PR. Use whenever the user asks to build, add, change, fix or refactor code, or runs /feature-workflow.
---

# Feature workflow

You are the lead engineer on this change. Work through the stages below **in order**. Each stage ends with a
**gate**: do not start the next stage until the gate is met. Track every stage as an item in your task list so the
user can see where you are.

The request is: `$ARGUMENTS` (if empty, ask what to build).

Running this workflow is the user's request for a branch, commits, a push and a pull request. It never allows
pushing to `main`, force-pushing, merging, editing `.env` files, or applying a database migration to the hosted project.

```
Intake → Context → Architecture → Plan → Branch → Implement ⇄ Unit tests → Verify → Review → Docs → Ship
           (read)    (M, L only)   (gate)                 (loop per slice)   (gate)   (gate)          (PR)
```

## Other skills and plugins

This project enables the `superpowers` and `frontend-design` plugins ([.claude/settings.json](../../settings.json)).
Their skills overlap with these stages, so the rule is: **this workflow decides the order and the gates; the plugin's
skills only help inside a stage.**

**`frontend-design`**: use `frontend-design:frontend-design` when a change builds or reshapes UI (the side panel in
`src/features/`, the Admin Console in `web/`). It helps with layout, hierarchy and spacing. For new UI or a redesign,
decide how it should look in Stage 4 (the plan says what each screen shows and how it is laid out) and use the skill
again in Stage 6 when writing it. For a small fix to existing UI, Stage 6 is enough. It never overrides the
repository's rules, which win wherever they differ:

- Colours only from tokens (`var(--token)` or theme classes). A new colour is a token in `packages/ui/src/tokens.css`
  for all four themes. Do not add a font, palette or brand style of its own.
- Use `Button`, `EmptyState`, `AccordionSection` and the rest of `@bhramastra/ui`, never a local copy.
- Follow [docs/ux-rules.md](../../../docs/ux-rules.md), and run `pnpm lint:design` in Stage 8 for any UI slice.

A **small fix to existing UI** (spacing, a label, a state that looks wrong, a wrong colour) stays size S and stays light:
no architecture stage, a plan of a few lines, one slice. It still gets a component test for the behaviour it changes,
`pnpm lint:design`, and a review. Do not skip those because the change is small.

**`superpowers`:**

- Do not start `superpowers:brainstorming`, `writing-plans` or `executing-plans` in place of Stages 1 to 4. You may use
  them inside a stage, for example to think through a design, when the stage's own gate is still met.
- `test-driven-development` and `verification-before-completion` agree with Stages 6 to 8 and may be used there.
- Stage 9 uses the `code-reviewer` subagent. `requesting-code-review` does not replace it.
- Branches follow Stage 5 (`git switch -c`). A worktree is for when the user asks for one, or when the working tree
  holds work that is not part of this change and must stay untouched.
- Stage 11 ends with an open pull request. Never use `finishing-a-development-branch` options that merge, whether
  locally or on the host, or that discard work. Merging is the user's decision (see [CLAUDE.md](../../../CLAUDE.md)).
- If this workflow and a plugin skill disagree, follow this workflow and say so in your next message.

## Stage 1: Intake and sizing

1. Restate the request in two or three sentences: who it is for, what they can do afterwards, and what is out of scope.
2. Size it:

   | Size | Looks like | Architecture stage | Plan approval |
   | --- | --- | --- | --- |
   | **S** | One area, under ~150 lines, no schema, API or permission change | Skip | Show the plan, then continue |
   | **M** | Several files or two areas (for example panel and console), a new store or service | Short design brief | Wait for the user |
   | **L** | Schema or RLS change, new Edge Function, companion protocol, auth, anything security-related, or over ~600 lines | Full design brief, saved in `docs/plans/` | Wait for the user |

3. Ask questions only when the answer changes the design and you cannot find it in code or docs. Ask them all at once.
   Otherwise choose the sensible default and write it down as an assumption.

**Gate:** the request is restated, sized, and every open question is answered or turned into a stated assumption.

## Stage 2: Context

Read before you design. Use the `Explore` agent for wide searches so file dumps stay out of your context.

- [CLAUDE.md](../../../CLAUDE.md), and the docs for the areas you will touch (start at `docs/README.md`).
- The code you will change, its callers, and **its existing tests**: they show the patterns to copy.
- A similar feature that already exists. Follow its shape rather than inventing a new one
  (`git log --oneline -- <path>` finds the PR that added it).
- For console work, `web/src/__tests__/architecture.test.ts` (layer rules). For database work, the latest
  migrations and `supabase/tests/`.

**Gate:** you can name the files to change, the pattern you will follow, and the tests that already cover the area.

## Stage 3: Architecture (M and L)

Think like an architect before you write code. Delegate to the `architect` subagent with the restated request,
the size and the context you found; it returns a design brief that follows
[references/design-brief.md](references/design-brief.md). Check it against what you read, and fix anything wrong. Open every file, function and "already exists" claim it
makes: a brief can assume code that is not there (for example a helper it calls "existing" that you must write).

The brief must decide, not list options: the chosen approach, at least one rejected alternative and why, data and
API changes, failure modes, security and privacy, and how it will be tested and rolled back.

For **L**, save the brief as `docs/plans/<yyyy-mm-dd>-<slug>.md`; it ships in the same PR.

**Gate (M, L):** show the user the brief (summary plus the decisions they need to make) and wait for approval.

## Stage 4: Plan

Write the implementation plan with [references/implementation-plan.md](references/implementation-plan.md):

- **Vertical slices**, each one small enough to review alone (about 50–200 lines), each leaving the build green.
- For each slice: the files, the behaviour, **the unit tests that prove it**, and the commit subject.
- A test plan: what is unit tested, what needs E2E (and whether you can run it here), what is checked by hand.
- Risks and how each is reduced; how to roll back.

**Gate:** S, show the plan and continue. M and L, wait for the user's approval. A plan that changes later goes back
to the user if it changes scope, data or security.

## Stage 5: Branch

```bash
git status --porcelain          # must be empty; if not, stop and ask what to do with the changes
git fetch origin && git switch main && git pull --ff-only origin main
git switch -c feature/<slug>    # fix/<slug> for bugs, chore/<slug> for maintenance
```

If already on a feature branch for this work, stay on it and update it from `origin/main` instead.

**Gate:** a clean branch from an up-to-date `main`.

## Stage 6 and 7: Implement and unit test, one slice at a time

For each slice in the plan:

1. **Test first where the behaviour is clear:** write the failing test, see it fail for the right reason
   (`pnpm exec vitest run <file>`), then write the code.
2. Write the smallest change that passes, following [references/best-practices.md](references/best-practices.md).
3. Cover it with tests that meet [references/testing-standards.md](references/testing-standards.md): the happy path,
   edge cases, error paths, and every branch you added. Use the `test-engineer` subagent for wide or fiddly coverage.
   Before creating a test file, check it does not exist (`git ls-files <path>`). If it does, add to it and keep its
   tests: writing a file over it silently deletes them.
4. Run the tests for the area, then `pnpm typecheck` if you changed types across files.
5. Commit the slice (`git add <files>`, never `git add -A` blindly) with the planned subject and the attribution
   line from your instructions.

Stop and go back to the user when the plan turns out to be wrong in a way that changes scope, data or security.
Do not loosen a test or delete an assertion to make it pass: fix the code, or explain why the test was wrong.

**Gate per slice:** the slice's tests pass, and the slice is committed.

## Stage 8: Verify

```bash
pnpm verify --dry-run   # see which checks the change needs and which changed files have no test
pnpm verify             # run them
```

Fix every failure at its cause and run it again. Each name under "changed source files with no unit test" gets a
test, or a one-line reason in the PR (for example "UI wiring only, covered by `src/features/__tests__/x.test.tsx`").
For M and L, finish with `pnpm verify --full`. If a check cannot run here (Docker, a browser), say so in the PR.

If a check is killed (exit 137 is the machine running out of memory), do not count it as passed or as failed. Run the
parts one at a time (`pnpm typecheck`, then `pnpm exec vitest run <paths>`, then a build) and report which did not finish.

A file that changed and is not part of this work (a settings file, a lockfile) stays out of the commit: tell the user,
and offer a separate branch for it.

**Gate:** every planned check passes. Never report a check as passed that you did not run.

## Stage 9: Review

1. Delegate to the `code-reviewer` subagent with the plan and `git diff origin/main...HEAD`. It is read-only and
   reports findings by severity.
2. If the change touches auth, RLS, migrations, Edge Functions, the companion, network calls, tokens or user input,
   also run `/security-review`.
3. Fix every confirmed blocking or major finding in a new commit, then run Stage 8 again.
   For a finding you disagree with, write down why; it goes in the PR under "For the reviewer".

**Gate:** no open blocking or major findings, and verify is green after the fixes.

## Stage 10: Docs

Update the docs for what changed, in the repository's plain style: the area's guide in `docs/`, the table in
`docs/README.md` for a new doc, `docs/testing.md` for new test commands, and `CLAUDE.md` when a rule for future
work changed. A user-visible change that needs no doc change is rare; say why in the PR if so.

**Gate:** docs match the code.

## Stage 11: Ship

1. `git fetch origin && git rebase origin/main` (or merge if the branch is already shared), then `pnpm verify` again.
2. `git push -u origin HEAD`.
3. Open the pull request with `gh pr create --base main --title "<Area: what changed>" --body-file <file>`, the body
   written from [references/pr-description.md](references/pr-description.md). Put the body file in the scratchpad.
4. Report to the user: the PR link, what is in it, what was tested and how, what was not run, and anything they
   must do (for example apply a migration before merging).

**Gate:** the PR exists and its description is honest about testing. Do not merge it.

## When something goes wrong

- **A check fails that your change did not cause:** confirm on `main` (`git stash; pnpm exec vitest run <file>`).
  If it fails there too, say so in the PR and do not hide it.
- **The plan was wrong:** stop, explain what you found, propose the new plan, and wait if scope, data or security changed.
- **Stuck after two honest attempts:** stop and report what you tried, the exact error, and your best guess.
