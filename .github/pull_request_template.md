## What
<!-- What someone can do now, or what bug is gone. One line per main piece of the change. -->

## Why
<!-- The problem. Link the design brief in docs/plans/ for a large change. -->

## How
<!-- The approach and the decisions that matter, with one rejected alternative when it is not obvious. -->

## Before merging
<!-- Migrations to apply, secrets to set, things to ship together. Delete this section if there is nothing. -->

## For the reviewer
<!-- Where to start reading, what is risky, follow-ups left out. -->

## Testing
<!-- What ran (pnpm verify / --full, with counts), new tests and what they prove, what was not run and why. -->

## Checklist
- [ ] Unit tests cover the new behaviour, including errors and edge cases
- [ ] `pnpm verify` passes (`--full` for large changes)
- [ ] Docs updated for what changed
- [ ] No secrets, no new hard-coded colours, no new permissions without a reason above
- [ ] Database changes are new migrations with row-level security and PGlite tests
