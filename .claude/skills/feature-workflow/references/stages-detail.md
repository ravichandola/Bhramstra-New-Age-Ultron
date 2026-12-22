# Detailed Stage Checklists (`feature-workflow`)

Load this reference when executing M/L changes, branching, or shipping (Stages 1–11 details & failure recovery).

## Stage 1–2: Intake, Size & Context
- **S**: One area, < ~150 lines, no schema/API/permission changes -> skip Stage 3; show plan & continue.
- **M**: Multi-file / two areas, new store or service -> short design brief; wait for user approval after Stage 3 & 4.
- **L**: Schema/RLS, Edge Function, companion protocol, auth/security, or > ~600 lines -> full brief in `docs/plans/<yyyy-mm-dd>-<slug>.md`; wait for approval.
- Ask blocking questions once; otherwise state sensible defaults as assumptions.
- Context: Read [CLAUDE.md](../../../../CLAUDE.md), area docs (`docs/README.md`), target callers & existing tests, closest prior feature (`git log --oneline -- <path>`). For console: `web/src/__tests__/architecture.test.ts`; for DB: use `supabase-enterprise` (`schema-summary.sh`) and `supabase/tests/`.

## Stage 3–4: Architecture & Plan
- M/L Stage 3: Delegate to `architect` with request, size, and context using [design-brief.md](design-brief.md). Verify every file/helper claim against source before presenting decisions.
- Stage 4: Write slice plan using [implementation-plan.md](implementation-plan.md) (vertical 50–200 line slices, files, behavior, unit tests, commit subject, test plan, risks, rollback). Re-confirm with user if scope/data/security shifts later.

## Stage 5–7: Branch, Implement & Test
- Stage 5: Ensure clean `git status --porcelain`; `git fetch origin && git switch main && git pull --ff-only origin main && git switch -c feature/<slug>` (or `fix/` / `chore/`). Stay on existing feature branch if continuing work.
- Stage 6–7 loop per slice:
  1. Test-first where behavior is clear (`pnpm exec vitest run <file>` fails for right reason).
  2. Minimal change following [best-practices.md](best-practices.md).
  3. Cover happy path, edges, error paths per [testing-standards.md](testing-standards.md); check `git ls-files <test-path>` before creating so existing tests aren't overwritten. Use `test-engineer` only for wide/complex coverage.
  4. Run area tests + `pnpm typecheck` (if types changed), then commit specific files (`git add <files>`, never `git add -A`).

## Stage 8–11: Verify, Review, Docs & Ship
- Stage 8: Run `pnpm verify --dry-run` then `pnpm verify` (`pnpm verify --full` for M/L). Account for every untested source file. On OOM (`exit 137`), run `pnpm typecheck`, `pnpm exec vitest run <paths>`, and builds individually. Keep unrelated dirty files out of commits.
- Stage 9: Pass plan + `git diff origin/main...HEAD` to `code-reviewer`; run `/security-review` if touching auth, RLS, migrations, Edge Functions, companion, network, tokens, or user input. Fix blocking/major issues and re-run Stage 8.
- Stage 10: Update area docs in `docs/`, `docs/README.md`, `docs/testing.md`, or `CLAUDE.md` as needed.
- Stage 11: `git fetch origin && git rebase origin/main`, re-run `pnpm verify`, `git push -u origin HEAD`, and create PR (`gh pr create --base main --title "<Area: what changed>" --body-file <scratch-file>`) using [pr-description.md](pr-description.md). Report PR link, summary, exact tests run/skipped, and manual prerequisites (e.g., apply migration before merge).

## Failure Recovery
- **Pre-existing failure**: Confirm on `main` (`git stash; pnpm exec vitest run <file>`); report honestly in PR.
- **Wrong plan**: Stop, explain findings, propose revised plan, wait if scope/data/security changed.
- **Stuck after 2 attempts**: Stop and report attempts, exact error, and best diagnosis.
