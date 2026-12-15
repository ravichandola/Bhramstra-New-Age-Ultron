# Unit testing standards

Every behaviour change ships with unit tests that would fail without it. `pnpm verify` names changed source files
that have no test next to them; each one gets a test or a stated reason.

## Where tests go

| Code | Test | Environment |
| --- | --- | --- |
| `src/<area>/x.ts` | `src/<area>/__tests__/x.test.ts` or `src/<area>/x.test.ts` (follow the folder) | jsdom (default) |
| React component | `*.test.tsx` with Testing Library | jsdom |
| `web/src/...` | next to the code, or `web/src/__tests__/` | jsdom |
| `server/...`, `scripts/...` | `*.test.ts` next to it | first line `// @vitest-environment node` |
| Database policies and functions | `supabase/tests/<topic>.test.ts`, run in PGlite | node |

`src/test/setup.ts` already provides `fake-indexeddb`, a `localStorage` mock and Testing Library cleanup.

## What to cover

For each unit, think through and test:

1. **Happy path:** the main thing it is for.
2. **Boundaries:** empty, one, many; zero and negative; very long strings; Unicode; the first and last item.
3. **Invalid input:** missing fields, wrong types from storage or the network, malformed messages.
4. **Errors:** the dependency throws or rejects; the network is down; the user is signed out. Assert what the user
   sees or what is returned, not only that "it does not crash".
5. **State over time:** before and after reload (persisted state), an earlier request finishing after a later one,
   repeating an action (idempotency).
6. **Every branch you added.** If a branch cannot be reached from a test, question whether it is needed.
7. **Regression:** for a bug fix, a test that fails on `main` and passes on the branch.

## How to write them

- **Behaviour, not implementation.** Assert outputs, rendered text, roles and store state, not private calls.
  For components, query by role and label (`getByRole('button', { name: 'Save' })`), then `data-testid` if needed.
- **One reason to fail per test**, with a name that reads as a sentence: `it('refuses a name that is only spaces')`.
- **Arrange, act, assert**, visibly separated. Build test data with small factory functions, not shared mutable fixtures.
- **Deterministic:** fake timers for time, fixed dates, seeded or explicit IDs; no real network, no sleeps.
  Reset Zustand stores and mocks in `beforeEach`.
- **Mock at the boundary** (Chrome APIs, Supabase client, fetch, the companion), never the unit under test.
  Prefer a small in-memory fake over deep `vi.mock` chains.
- **Fast:** a unit test runs in milliseconds. Slow means it is doing I/O it should not.
- **No snapshot tests** for logic; small inline snapshots only for stable generated text (for example an export).

## Never

- Delete, skip (`it.skip`, `.only`) or weaken an assertion to make a run pass.
- Assert on something the test itself set up ("tests the mock").
- Leave a test that passes when the feature is removed.

## Commands

```bash
pnpm exec vitest run src/store            # a folder
pnpm exec vitest run src/a/__tests__/b.test.ts -t "refuses"   # one test by name
pnpm test                                 # everything, as CI runs it
pnpm verify --dry-run                     # which changed files have no test
```
