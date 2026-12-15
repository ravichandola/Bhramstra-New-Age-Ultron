# Pull request description

The title is the change in the form `Area: what changed for the user`, under 70 characters.
The body follows `.github/pull_request_template.md`, filled in honestly. Write for the reviewer: what to look at, and
what was and was not tested. Leave out a section that does not apply rather than writing "N/A".

```markdown
## What
- What a person can do now that they could not before (or what bug is gone), in plain words.
- The main pieces of the change, one line each.

## Why
The problem, in a sentence or two. Link the design brief in `docs/plans/` for an L change.

## How
The approach and the important decisions, including one rejected alternative when it is not obvious.

## Before merging
Steps someone must take: apply `supabase/migrations/<file>.sql` to the hosted project, set a secret, ship the
extension and console together. Leave out when there is nothing.

## For the reviewer
Where to start reading, what is risky, findings from the review you chose not to act on and why, follow-ups left out.

## Testing
- `pnpm verify` (or `--full`): what ran, with test counts.
- New tests: the files, and what they prove.
- Not run here, and why (for example: backend E2E needs Docker).
- Manual checks, if any.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

Rules: never claim a check passed that you did not run; mention every known failure; list new permissions, new
environment variables and migrations explicitly.
