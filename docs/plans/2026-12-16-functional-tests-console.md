# Functional tests in the Admin Console

Size: L · Status: approved 2026-12-16

## Problem

The functional regression suite (`tests/functional-regression`) runs from a terminal with `pnpm test:functional`.
Before running it, you start Docker and the local Supabase yourself, choose specs with Playwright filters, and get
one HTML report that every run overwrites. You want to tick the features to test in the Admin Console you already
have open, press Run, watch each test pass or fail, and find past runs under Reports. This must exist only on your
own computer, under `pnpm admin:dev`, and never in the hosted console.

## Decisions

- **Where:** a sidebar page **Functional tests** (Testing group, `#/functional`) for choosing specs, running, the
  active run and the history. Reports gets a section, **Functional tests (this computer)**, with the 10 newest runs.
- **Who:** any signed-in role. The page only acts on the computer it runs on.
- **Unit of choice:** a spec file. Tick boxes per spec and per area, plus Select all. Extras: a tag filter
  (`@positive` / `@negative`), **Watch the browsers** (`HEADED=1`) and **Rebuild the extension**.
- **Retention:** the newest 30 runs are kept in `.functional-runs/<run id>/` (git-ignored). Older run folders are
  deleted.
- **Progress:** the page polls once a second. Requests carry a token header, and the runner reads the NDJSON file
  that a small Playwright reporter writes.

## Approach

A Vite plugin, `functionalRunner()` in `web/dev-runner/`, runs only under `vite` (command `serve`), not under
preview, only in mode `development`, and never when `CI` or `BHRAMASTRA_FUNCTIONAL` is set. The suite's own console
runs as `--mode e2e`, so the runner never appears there.

The plugin does three things:

1. **Token:** a random token, made fresh at each start and kept in memory only. It is put into the page as
   `<meta name="bhramastra-functional-token">`.
2. **API:** middleware on `/__functional/api/*`: list specs, start a run, read progress, cancel, history.
3. **Reports:** read-only file serving on `/__functional/reports/<run id>/…`, limited to that run's `report/`
   folder.

A run goes through these steps:

1. **Check the request.** Specs must come from the allow-list of spec files that exist on disk. Only one run at a
   time; a second request gets 409.
2. **Docker.** If it is not running, macOS opens Docker Desktop and the runner waits up to 3 minutes. Other systems
   get a message.
3. **Supabase.** If `supabase status` fails, the runner runs `supabase start`, which applies the migrations itself.
   It does not run `supabase migration up`: a local database with another branch's migrations would fail it. The API
   address must be local, or the run stops.
4. **Build.** The extension is built only when the selection has extension or cross-app specs and either the build
   is older than the source or **Rebuild** is ticked. Otherwise the runner passes `--skip-build`.
5. **Run.** `node scripts/functional.mjs <flags> <spec paths>`, started with an argument array and no shell, in its
   own process group. The child gets no `WXT_*` variables. It gets `FR_RUN_DIR` (and `HEADED=1` if asked).
6. **Per-run output.** With `FR_RUN_DIR` set, the suite config writes the HTML report and artifacts into the run
   folder and adds `web/dev-runner/eventsReporter.ts`. That reporter appends one line per event to `tests.ndjson`.
   The command line works as before when `FR_RUN_DIR` is not set.
7. **Record.** The runner reads `tests.ndjson` as it grows and updates `run.json`, writing a temporary file and
   renaming it.

Keeping it out of production:

- The page, the adapter and the Reports section exist only under `import.meta.env.DEV` and when the token is there.
- The `devOnlyGuard()` build plugin fails `pnpm admin:build` if runner code or markers reach `dist-admin`.

## Alternatives rejected

| Option | Why not |
| --- | --- |
| Runner in the companion (`server/`) | It ships to customers; dev-only process control would ship with it |
| A separate local server | One more process to start, cross-port CORS to open, and the token handover is its own problem |
| Playwright UI mode | No Docker or Supabase start, no history, nothing on Reports. It stays the tool for debugging one test |
| Runs in Supabase | The hosted project must not be touched; the local database is wiped by resets and by the tests |
| Server-Sent Events | `EventSource` cannot send headers, so the token would sit in the URL |
| Always build the extension | About a minute wasted on every admin-only run |

## Interfaces

Shared types are in `web/src/domain/functionalTests.ts`: `FunctionalSpec`, `FunctionalRun` (status `preparing |
running | passed | failed | cancelled | error | interrupted`, phase, counts, failures, `hasReport`) and `TestEvent`
(`begin`, `testEnd`, `end`).

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /__functional/api/specs` | | `{ specs }` |
| `GET /__functional/api/runs?limit=30` | | `{ active, runs }`, newest first |
| `GET /__functional/api/runs/:id?after=<seq>` | | `{ run, events, next }` or 404 |
| `POST /__functional/api/runs` | `{ specs, grep, headed, rebuild }` (JSON, at most 16 KB) | 201 `{ run }`, 400, 409 |
| `POST /__functional/api/runs/:id/cancel` | | 202 `{ run }`, 409 |
| `GET /__functional/reports/:id/<path>` | | the report file, or 404 |

The application layer gets a `FunctionalRunner` port and an optional `Services.functional`.

## Failure modes

| Case | What the person sees |
| --- | --- |
| Docker missing, or not started in 3 minutes | The run ends with a sentence saying what to do |
| Supabase does not start, or is not local | The run ends with the last log lines |
| The build or setup fails before the tests start | The run ends with the log tail |
| A test fails | A red row as it happens, the failure list and a link to the report |
| A run is already going | The page switches to it |
| The tab is closed during a run | The run continues; reopening the page shows it |
| Cancel | SIGINT to the process group, then SIGTERM, then SIGKILL; status `cancelled` |
| The dev server stops or crashes | The run becomes `interrupted` (at once, or at the next start) |
| The dev server restarted, so the old token is wrong | 403, shown as "The dev server restarted. Reload this page." |

## Security

- **Network:** it runs only on a dev server bound to localhost. It turns itself off when `--host` exposes it.
- **Host header:** must be `localhost`, `127.0.0.1` or `[::1]` on the dev port. This blocks DNS rebinding.
- **API requests:** need the token header, compared in constant time. Cross-origin and cross-site requests are
  refused. Vite's CORS is off (`server.cors: false`), so no other page can read the token. A POST must be
  `application/json`.
- **Reports:** need the Host check and a same-origin request. Paths are decoded once; `..`, backslashes and NUL are
  refused; `realpath` must stay inside the run's `report/` folder. Responses carry `nosniff`.
- **Processes:** no shell. Spec paths are checked against a regular expression and the list on disk, and the tag is
  an enum.
- **Hosted project:** never used. The Supabase address is checked, `scripts/e2e-env.mjs` checks it again, and the
  child gets no `WXT_*` variables.
- **Data:** nothing leaves the computer.

## Testing

Unit tests (Node) under `web/dev-runner/`:

- guards
- request validation
- spec listing
- run state and parsers
- the build decision
- the runner flow, with injected process functions
- safe report paths
- the HTTP middleware on a real `http` server
- the build guard
- the events reporter

jsdom tests:

- the domain helpers
- the fetch adapter
- the page, with a fake runner
- the Reports section
- the sidebar without the runner

No E2E test: it would need Docker inside Docker. Check it by hand with the steps in `docs/admin-console.md`.

## Rollout and rollback

Nothing to deploy: no migration, no hosted change. To roll back, revert the commits and delete `.functional-runs/`.
