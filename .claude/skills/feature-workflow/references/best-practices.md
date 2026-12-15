# Engineering practices

The checklist applied while writing code (Stage 6) and while reviewing it (Stage 9). Project-specific rules come
first because they are the ones a newcomer breaks.

## Bhramastra rules

- **Follow the existing pattern** for the area (store, service, port, feature folder) before inventing one.
- **Admin Console layers:** domain and application know nothing about React, Supabase or `@bhramastra/ui`;
  only infrastructure talks to Supabase. `web/src/__tests__/architecture.test.ts` enforces it.
- **UI:** shared components and tokens from `@bhramastra/ui`; no hex, `rgb()` or arbitrary colour classes.
  One primary action per view; reveal controls are toggles with `aria-expanded` ([UX rules](../../../../docs/ux-rules.md)).
- **Extension runtime:** the MV3 worker can stop at any time, so persist state in `chrome.storage` or Dexie.
  Messages between panel, worker, content script and companion have typed shapes; validate what arrives.
- **Database:** a new timestamped migration (never edit a merged one), row-level security on every new table,
  policies tested in `supabase/tests/` with PGlite. Things that must change together go in one function or transaction.
- **Local and team modes both work.** A signed-out user must not see errors from team-only code paths.

## Design

- One reason to change per module. Push I/O (Chrome APIs, Supabase, fetch, timers, `Date.now()`) to the edges and
  keep decision logic in pure functions that tests can call directly.
- Depend on small interfaces you can fake in tests, not on concrete clients.
- Make illegal states unrepresentable: discriminated unions over boolean flags; `readonly` where data is not mutated.
- No speculative generality. Build what the plan needs; leave a clear seam, not a framework.
- Keep backwards compatibility for stored data: new fields are optional or have defaults; old records still load.

## Code

- TypeScript strict. No `any`, no non-null `!` and no `as` casts on external data without a comment explaining why;
  parse and validate input at the boundary instead.
- Names say what something is in the domain (`approvedTestCases`, not `list2`). Functions do one thing.
- Handle errors where you can do something useful; otherwise let them reach a place that tells the user.
  Never swallow an error silently. Messages say what happened and what to do next.
- No dead code, commented-out code or debug logging left behind. No `TODO` without the reason and an owner.
- Comments explain **why**, not what. Public functions get a one-line doc comment when the name is not enough.
- Async: no floating promises; cancel or ignore stale results (a later request must win over an earlier one).
- Performance: no work in render that belongs in a memo or a store; virtualise long lists (the panel uses
  `@tanstack/react-virtual`); do not load all of IndexedDB to show one page.

## Security

- Treat page content, recorded data, imported files and companion messages as untrusted.
- No `innerHTML` or `dangerouslySetInnerHTML` with data; no `eval` or `new Function`.
- Secrets never in code, logs, error messages, test fixtures or screenshots.
- Least privilege: no new extension permission or host permission without saying why in the PR
  (and updating `docs/store/permissions.md`).
- Authorisation lives in the database (RLS), not in hidden buttons.

## Change hygiene

- Small, focused commits; each one builds. Subjects in the form `Area: what changed for the user`.
- Do not mix a refactor with a behaviour change in one commit.
- Do not reformat files you are not otherwise changing.
- Update the docs in the same PR as the code.
