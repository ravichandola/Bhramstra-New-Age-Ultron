# Testing

| Command | What it runs | Needs |
| --- | --- | --- |
| `pnpm test` | Unit tests (Vitest), including the database rules in PGlite (`supabase/tests`) | Nothing |
| `pnpm test:e2e` | Extension E2E (`e2e/`), built extension in `.output/chrome-mv3` | `pnpm build` first |
| `pnpm test:e2e:backend` | Sign-in, workspaces, Admin Console and access rules (`e2e-backend/`) against a local Supabase | Docker |

To click through the app by hand against a local database, use `pnpm start` (see [Testing and deployment](./testing-and-deployment.md#local-development-with-the-database)).

## Backend E2E against a local Supabase

Docker Desktop must be running. The Supabase CLI is a dev dependency, so nothing else needs installing.

```sh
pnpm install
pnpm exec playwright install chromium   # once
pnpm db:start                           # first run downloads the images, a few minutes
pnpm test:e2e:backend
pnpm db:stop                            # when done; keeps the data. `pnpm db:stop --no-backup` wipes it
```

`pnpm db:start` runs Auth, the REST API, Postgres with every migration in `supabase/migrations`, and Mailpit
(a local inbox at http://127.0.0.1:54324). The settings are in `supabase/config.jsonc`: email confirmation is on,
as in the hosted project, and the emails carry the 6-digit code (`supabase/templates`). The specs read the code
from Mailpit. Studio, Storage, Realtime and Edge Functions are off to keep the stack small; switch them on there
if you need them. `pnpm db:reset` re-applies the migrations to an empty database.

`pnpm test:e2e:backend` does three things:

1. `scripts/e2e-env.mjs` asks `supabase status` for the local URL and anon key and writes `.env.e2e`
   (git-ignored). It refuses anything that is not localhost. Your `.env` is never read or changed.
2. `wxt build --mode e2e` builds the extension with those values into `.output/chrome-mv3-e2e`, so the normal
   build in `.output/chrome-mv3` stays as it was.
3. Playwright runs `playwright.backend.config.ts`. It starts the Admin Console in mode `e2e` on port 5175 (so it
   does not clash with `pnpm admin:dev` on 5174) and runs Chromium headless. Set `HEADED=1` to watch.

Every run signs up new accounts with unique addresses (`…@e2e.test`), so runs do not depend on each other and
the database does not need resetting between them.

| Spec | Covers |
| --- | --- |
| `sign-in.spec.ts` | Create account with the emailed code (a wrong code is refused), sign out, wrong password, sign in, session kept on reopen |
| `workspace-invite.spec.ts` | Two browsers: owner creates a team workspace from the account menu, invites the second account, which sees the dot, joins, and both see the same workspace |
| `admin-console.spec.ts` | Admin Console: email sign-in, invite, change a role, revoke an invite, save a rule, each entry in the Activity log |
| `access.spec.ts` | Through the real REST API: a non-member and the anon key read nothing; a tester cannot change roles, invite, remove people or change rules |

To run one spec after the first full run: `pnpm exec playwright test -c playwright.backend.config.ts sign-in`.
After changing extension code, run `pnpm test:e2e:backend` again so the e2e build is fresh.

## CI

`.github/workflows/ci.yml` runs on every pull request: unit tests, typecheck and both builds in one job, and the
backend E2E in another (`supabase start` on the Ubuntu runner, Chromium only, pnpm and browsers cached). The
Playwright report is uploaded when the backend job fails.
