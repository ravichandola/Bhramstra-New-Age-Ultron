# Functional and regression suite

End-to-end tests of every feature, positive and negative, across the **Admin Console** and the **extension**,
against a local Supabase in Docker. Written in Playwright and TypeScript with the Page Object Model.

**It never runs in CI.** The config refuses to load when `CI` is set, and only `pnpm test:functional` runs it.

## Run it

```bash
pnpm db:start                                   # once: local Supabase in Docker (Docker Desktop must be running)
pnpm test:functional                            # everything: writes .env.e2e, builds the extension (mode e2e), runs
pnpm test:functional --project admin            # one area: admin, extension or cross
pnpm test:functional --grep @negative           # only negative cases (or @positive)
pnpm test:functional --skip-build               # reuse the last extension build
HEADED=1 pnpm test:functional --project cross   # watch the browsers
FR_WORKERS=4 pnpm test:functional               # more in parallel (default 2)
```

The HTML report is in `playwright-report/functional-regression/`. Traces, screenshots and videos of failures are in
`test-results/functional-regression/` (`pnpm exec playwright show-trace <trace.zip>`).

Every test in the HTML report also has a **What happened** attachment: an ordered plain-language summary of supported
browser actions and checks, with failed steps marked. Entered values are omitted. The original Playwright steps,
errors and traces remain available for investigation. Low-level operations without a readable description remain in
the original steps and may not appear in the summary; existing reports are unchanged until the tests run again.

It runs only against the local stack: `scripts/e2e-env.mjs` and `e2e-backend/support.ts` refuse any Supabase that is not
localhost, and the Admin Console is started in mode `e2e` on port 5177. The hosted project in `.env` is never used.

### From the Admin Console

Under `pnpm admin:dev`, the console's **Functional tests** page runs the same suite: tick specs, press Run, and watch
each test finish. It starts Docker and the local Supabase if needed and skips the extension build when it is fresh
(see [Admin Console](../../docs/admin-console.md#functional-tests-dev-only)).

Each run from the console gets its own folder, `.functional-runs/<run id>/` (git-ignored), with `run.json`,
`tests.ndjson` (one line per test event), `log.txt`, `report/` and `artifacts/`. The newest 30 are kept. This works
through `FR_RUN_DIR`: when it is set, the config writes the report and artifacts there and adds
`web/dev-runner/eventsReporter.ts`. Without it, the command line works as above.

Do not run the suite from the console and the command line at the same time: both use the same local database and
the same e2e build.

## What it covers

| Project | Folder | Covers |
| --- | --- | --- |
| `admin` | `admin/` | Sign-in; pages by role; members, invites and roles; features per person; CI tokens; rules; test cases (search, filter, approve, reject, bulk approve); suites and runs; reports, scans and metrics; connectors (MCP tokens); data and region (retention, deleting the workspace); access from outside the workspace |
| `extension` | `extension/` | Sign-in, create account, guest mode, team workspace; record (steps, pause and resume, environments); review on this computer (edit, submit, authorize, reject, withdraw, delete); export (Playwright, JSON, CSV, delete all data); quick audit; repository views and manual suites; metrics; theme |
| `cross` | `cross/` | Journeys across both apps: a feature switched in the console, then the extension and the console checked; record in the extension → review in the console → status back in the extension; send back with a comment; self-approval rule; invite from the console → join in the panel; role change and removal |

Every test is tagged `@positive` (the feature works) or `@negative` (bad input, missing rights or a refused action
is handled), or both.

## How it is built

```
tests/functional-regression/
  playwright.config.ts   projects admin, extension, cross; refuses CI; starts the console on :5177
  fixtures.ts            test = base.extend: disposal, data, admin, asAdmin, extension, testApp
  pages/console/         one page object per Admin Console page, AdminConsole bundles them
  pages/panel/           one page object per panel screen, ExtensionPanel launches Chromium with the extension
  support/disposal.ts    DisposalContext
  support/data.ts        TestData: accounts, workspaces, test cases, suites, tokens, through the real database functions
  support/testApp.ts     a small shop (sign-in, products, cart, a page with known accessibility problems)
  admin/ extension/ cross/   the specs
```

- **Page Object Model.** Specs never use raw selectors. They call page objects (`admin.members.invite(...)`,
  `ext.record.startOn(app)`, `ext.review.submit()`). When the UI changes, only the page object changes.
- **Real access rules.** Data is created by the signed-in accounts themselves through the same database functions the
  apps call, never with a service key, so a test passes only if the real row-level security allows it.
- **Clean up with DisposalContext.** Everything a test creates registers how to remove it: accounts, workspaces,
  CI tokens, emails in Mailpit, second browsers. After every test, passed or failed, the steps run newest first, so
  members leave before their workspace is deleted and a workspace is deleted before its owner. If a test signed an
  account out everywhere, the session is renewed first. A clean-up step that fails fails the test, so leftover data
  is never silent. Accounts made through the UI are taken over with `data.adopt(email)`.

```ts
test('@positive ...', async ({ admin, data, extension }) => {
  const team = await data.team('demo', ['tester']);   // removed after the test
  await admin.signIn.signIn(team.owner);
  await admin.shell.open('Features');
  ...
});
```

## Add a test

1. Use what a person sees: add a method to the page object (`pages/…`) if the action is new.
2. Create data with `data.*`. For something new, add a method to `TestData` that registers its clean-up with
   `this.disposal.defer(label, fn)`.
3. Tag it `@positive` or `@negative`, and assert on the result in **both** apps when the feature spans them.
4. `pnpm exec tsc -p tests/functional-regression/tsconfig.json`, then run it with `--grep`.

## Bugs it found

- `set_feature` stored any text as a feature id and logged it. Fixed by `supabase/migrations/20261223090000_feature_ids.sql`
  (unit tests in `supabase/tests/featureAccess.test.ts`); `admin/features.spec.ts` checks it end to end.
- Deleting an account failed for anyone who had written a shared row (an environment, suite, run…) in a workspace
  they did not own: a write trigger put the deleted person's id back into `created_by` / `updated_by` and the foreign
  key refused it. Found by this suite's cleanup. Fixed by
  `supabase/migrations/20261223100000_account_deletion_keeps_shared_rows.sql` (unit tests in
  `supabase/tests/accountDeletion.test.ts`); every cross-app journey's cleanup checks it end to end.

## What it cannot cover here

The local stack differs from the hosted project, so these are not tested end to end:

- **Emails sent by Edge Functions** (invite emails): Edge Functions are off locally. The invite is still saved and tested.
  Sign-up codes do arrive, through Mailpit.
- **Google, Microsoft and GitHub sign-in**: they do not work on the local stack.
- **Jira OAuth**: no Atlassian app locally; only the Connectors page and MCP tokens are tested.
- **Suite runs by the companion**: runs are asked for, queued and cancelled, but no companion runs them.
- **The hosted project itself**: a migration not applied there, or a wrong setting, is not caught by this suite.
