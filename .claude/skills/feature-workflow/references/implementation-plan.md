# Implementation plan template

The plan turns the design into slices that each leave `main` shippable. Show it to the user in this shape.

```markdown
## Plan: <feature>  (size S | M | L)

Branch: feature/<slug>
Assumptions: <anything decided without asking>

### Slices
1. **<Area: what changes>** (commit subject)
   - Files: `src/...`, `src/.../__tests__/....test.ts`
   - Behaviour: <what works after this slice>
   - Tests: <test names, in plain words: "refuses an empty name", "keeps the order after reload">
2. ...

### Test plan
| Level | What | Command |
| --- | --- | --- |
| Unit | <modules> | `pnpm exec vitest run <paths>` |
| Database | <policies, functions> | `pnpm exec vitest run supabase/tests/<file>` |
| E2E | <spec or "not needed because ..."> | `pnpm test:e2e` (needs a build) |
| Manual | <steps a person can follow> | — |

### Risks
| Risk | Reduced by |
| --- | --- |

### Rollback
<revert the PR; migration down steps if any>
```

## Rules for slicing

- **Vertical, not horizontal.** "Types, then store, then UI, then tests" is horizontal and leaves half-built code in
  between. Prefer "the store can do X, with tests", then "the panel shows X, with tests".
- **Tests travel with their code.** No "add tests" slice at the end.
- **Refactors go first and alone.** A slice that moves code changes no behaviour, so a reviewer can trust it quickly.
- **Migrations go first.** The schema slice, with its PGlite tests, lands before the code that uses it.
- **Each slice compiles and passes its tests.**
