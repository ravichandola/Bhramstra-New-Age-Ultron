# Testing

| Command | What it runs | Needs |
| --- | --- | --- |
| `pnpm test` | Unit tests (Vitest), including the database rules in PGlite (`supabase/tests`) | Nothing |
| `pnpm test:e2e` | Extension E2E (`e2e/`), real Chromium with the extension from `dist/` or `.output/chrome-mv3` (both written by `pnpm build`) | `pnpm build` first |
| `pnpm test:e2e e2e/table-checks-live.spec.ts` | Table checks in Chromium: native, ARIA, div/CSS-grid and virtualised tables, live result against the exported `checkTable` helper | `pnpm build` first (loads `dist/`) |
| `BHRAMASTRA_DEMO_SITES=1 pnpm exec playwright test e2e/table-checks-demo-sites.spec.ts` | Table checks on the public demo pages of AG Grid, MUI Data Grid, Angular Material and Ant Design (needs the network; skipped otherwise) | Pages are not ours: if one fails, look at the page first |
| `pnpm test:e2e e2e/table-checks-recording.spec.ts` | The real recording flow in the side panel: start recording, pick a table, edit and save table checks (pass and fail), read them in the exported spec, stop and see them in the drafted test case. With `BHRAMASTRA_DEMO_SITES=1` it also picks a table on the AG Grid and Ant Design demo pages | `pnpm build` first; the panel's "Continue without account" is clicked when the build has a backend |
| `pnpm test:e2e e2e/pdf-checks-live.spec.ts` | PDF checks in headless Chromium: a PDF inline behind a cookie at an address that is not a `.pdf`, an attachment and a `blob:` download, read by the exported `checkPdf` helper and compared with the panel evaluator | Nothing (does not load the extension) |
| `pnpm test:e2e e2e/pdf-viewer-recording.spec.ts` | Recording a page with a pdf.js style viewer, adding PDF checks (pass and fail) from a chosen file in the panel, and reading them in the exported spec | `pnpm build` first |
| `pnpm test:e2e:backend` | Sign-in, workspaces, Admin Console and access rules (`e2e-backend/`) against a local Supabase | Docker |
| `pnpm lint:design` | No new hard-coded colours outside `packages/ui` | Nothing |
| `pnpm lint:workflow` | Claude agents, skills and `CLAUDE.md` are valid ([Agentic workflow](./agentic-workflow.md)) | Nothing |
| `pnpm verify` | The checks above that the changed files need, and changed code with no unit test | Nothing |
| `pnpm test:functional` | Functional and regression journeys, feature by feature, across the Admin Console and the extension ([`tests/functional-regression`](../tests/functional-regression/README.md)). Never in CI | Docker, local Supabase |
| `pnpm test:visual` | Screenshots of the Admin Console and the side panel (`e2e-visual/`), compared in the Playwright Docker image | Docker, local Supabase |

To click through the app by hand against a local database, use `pnpm start` (see [Testing and deployment](./testing-and-deployment.md#local-development-with-the-database)).

## Extension E2E (`e2e/`)

Most specs load the extension from `dist/` (run `pnpm build` again after changing extension code). CI does not run
them; run them before you change the side panel, the recorder or the AI tester.

- **Sign-in screen.** `pnpm build` reads your local `.env`. If it has a backend, the panel opens on the sign-in screen
  and `bhramastra-panel` does not exist yet. Call `waitForPanel(panel)` from `e2e/panel.ts` after opening
  `sidepanel.html`; it clicks "Continue without account" when the sign-in screen shows, and does nothing otherwise.
- **Record tab sections.** The Record tab is an accordion and only one section is open. Click `section-steps` before
  reading `actions-list`, `checkpoints-collapsible` before `checkpoints-list`, and `section-details` or `section-again`
  after a stop. Stop moves the panel to Review when something was recorded, so click `tab-overview` to see the status pill again.
- **Checkpoints.** The composer starts on `visible`. Choose `text_equals` in `cp-kind-select` to get `cp-expected-input`.
- **AI tester.** It works in its own window, which closes when the run ends, so check the page while the run is
  paused on an approval. Turn off `agent-clean` ("Fresh browser"); Incognito needs "Allow in Incognito".
- **Serial groups.** After one failure in a `describe.serial` group (for example `scan`, `extension-cdp-diagnostics-live`, `regression-suite`) the rest
  report "did not run". Fix the first failure first.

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

## Functional regression suite

`pnpm test:functional` runs about 80 end-to-end journeys, positive and negative, through page objects: a feature is
switched in the console, used in the extension, and checked in both. Every account, workspace and token a test makes
is deleted afterwards. It runs only when you call it: the script refuses to start when `CI` is set, and it uses the
local Supabase only. Add `--skip-build` to reuse the last e2e build, `HEADED=1` to watch, or a path to run one spec.
See [its README](../tests/functional-regression/README.md).

You can also run it from the Admin Console under `pnpm admin:dev`: the **Functional tests** page picks specs, starts
Docker and Supabase for you, shows each test as it finishes, and keeps the newest 30 runs with their reports
([Admin Console](admin-console.md#functional-tests-dev-only)).

## Design guardrails

Colours live only in `packages/ui/src/tokens.css` ([UX rules](./ux-rules.md)). Two checks keep the apps on it.

### `pnpm lint:design`

`scripts/check-design-tokens.mjs` scans `.ts`, `.tsx` and `.css` under `src/` and `web/src/` and fails on a
hard-coded colour: a hex value (`#abc`, `#aabbcc`, `#aabbccdd`), a colour function with literal values (`rgb()`,
`rgba()`, `hsl()`, `oklch()` and the like) and Tailwind arbitrary colours such as `bg-[#123456]`. It prints the file,
line and value, and says to use a token from `packages/ui/src/tokens.css`.

It skips `packages/ui`, test files (`*.test.*`, `__tests__/`, `src/test/`), generated files, comments, SVG path
data (`d="M…"`), data URIs, and colour functions built from a token (`rgb(var(--x) / 0.5)`, `color-mix(…var(--x)…)`).

`scripts/design-tokens-baseline.json` holds:

- `files`: the colours each file had when the check was added. A file may stay at its number or go below it; one
  more fails. After moving a file onto tokens, run `pnpm lint:design --update` (it only ever lowers numbers and
  drops clean files) and commit the JSON. Do not raise a number to make CI pass: add a token instead.
- `exempt`: files that are not themed app UI, each with the reason: the exported HTML reports (opened outside
  the app), canvas drawing on the sign-in intro, the Google and Microsoft logos, and the content script's overlay
  in the page under test. Keep this list short.

The script has its own tests (`scripts/check-design-tokens.test.ts`, run by `pnpm test`). It is plain Node with
no dependencies; the repo has no ESLint or Stylelint, and one pass over TypeScript and CSS covers both.

### Visual regression screenshots

`e2e-visual/` takes screenshots of the main screens and compares them with the committed ones in
`e2e-visual/__screenshots__/`:

| Spec | Screens |
| --- | --- |
| `admin.visual.spec.ts` | Admin Console: sign-in, then Overview, Members and invites, Sign-in and review rules, Activity log for an owner with one member and one pending invite (real data in the local Supabase) |
| `panel.visual.spec.ts` | Side panel as a page: the sign-in card (`sidepanel.html?login`), and the demo session (Load demo session) in the dark, light, reading and matrix themes (`bhramastra:theme`, checked on `data-theme`) |

Fonts and text rendering differ between macOS, Windows and Linux, so screenshots are only taken and compared in
the official Playwright Docker image (`mcr.microsoft.com/playwright:v<version>-noble`, x86-64, the version in
`node_modules/@playwright/test`), on every machine and in CI. Docker and the local Supabase must be running:

```sh
pnpm db:start
pnpm test:visual                          # compare with the committed screenshots
pnpm test:visual:update                   # after an intended UI change: write new screenshots, then commit them
pnpm test:visual -- panel                 # one spec; anything after -- goes to Playwright
VISUAL_SKIP_BUILD=1 pnpm test:visual      # reuse the builds from the last run
```

`scripts/visual.mjs` writes `.env.e2e`, builds the extension (`.output/chrome-mv3-e2e`) and the Admin Console
(`dist-admin-e2e/`, git-ignored) in mode `e2e` on your machine, then runs `playwright.visual.config.ts` in the
container with the repo mounted. On Linux the container uses the host network; on macOS and Windows a small
forwarder inside it (`scripts/tcp-forward.mjs`) passes the Supabase and Mailpit ports through to the host. Running
the config outside the container is refused, so nobody commits screenshots from another system by mistake.

What changes between runs is held still: the test accounts' generated names and addresses are shown without
their random part, relative times and date stamps are replaced with fixed text, the panel's
clock is fixed, the sign-in backdrop canvas (random particles) is hidden, and animations and the caret are off.
When a comparison fails, the expected, actual and diff images are in `test-results/visual/` (and in the CI
artifact `playwright-report-backend`).

## CI

`.github/workflows/ci.yml` runs on every pull request: unit tests, `pnpm lint:design`, typecheck and both builds in
one job, and the backend E2E in another (`supabase start` on the Ubuntu runner, Chromium only, pnpm and browsers
cached), followed by `pnpm test:visual` against the same local Supabase. The Playwright reports and screenshot
diffs are uploaded when the backend job fails.

A third job builds the companion package on Linux, macOS and Windows, installs it with the real install script and replays one step (`pnpm companion:smoke`). Pushing a `v*` tag runs `.github/workflows/release.yml` ([Releasing](./releasing.md)).

```mermaid
flowchart LR
  PR["Pull request"] --> Unit["Unit tests, lint, typecheck, builds"]
  PR --> E2E["Backend E2E and screenshots"]
  PR --> Installer["Companion install: Linux, macOS, Windows"]
```
