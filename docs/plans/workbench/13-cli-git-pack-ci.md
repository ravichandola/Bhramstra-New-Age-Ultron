# 13 CLI, Git pack and CI templates

Size: L. Requirements: WB-CI-01, 02, 03, WB-IMP-05 (pack). Release: R2. Branch: `feature/workbench-cli`.
Needs plan 11 (suites). Can run before plan 12 because the CLI runs locally.

## What exists

- Existing **CI tokens** (`docs/Security` and Admin Console "CI tokens", `web/src/features/ci-tokens`) used by other
  features to publish results.
- The Node companion and `server/` build (`pnpm build:server`). No CLI for the Workbench, no pack format.

## Goal

`bhramastra-api run <pack or suite>` runs an approved suite in CI with exit codes **0** passed, **1** test failures,
**2** configuration, **3** tool error. It writes JUnit XML and JSON, can publish the result to the workspace with a
CI token, and ships templates for Azure DevOps and GitHub Actions. A **Git pack** is a suite and its requests as
files in a repo.

## Non-goals

A GUI, running unapproved suites, npm publishing (a person publishes; the AI only prepares the package).

## Design decisions

1. **Pack format** (`manifestVersion: 1`; the CLI reads N and N-1): folder `bhramastra-api/` with `pack.json`,
   `requests/*.json` (one file per request, stable file names from ids, sorted keys, no trailing noise so diffs are
   clean), `suites/*.json`, `environments/*.json` (variables and **secret names**), `data/*.csv`. **No secret
   values anywhere**; a pack checker refuses credential-looking values (reuse the credential-name rule).
2. **Export and import of packs** from the Console (extends plan 03's Export dialog) and the CLI
   (`pack pull` writes a pack from a workspace suite using a CI token; `pack push` is out of scope).
3. **CLI in `server/api/cli/`**, built to `dist-server/`, same engine and `api-node` runner as the companion.
   Secrets from environment variables named by the pack: `BHRAMASTRA_SECRET_<NAME>`; a missing secret stops before
   any send with exit 2 and names the key (WB-ENV-04).
4. **Reports:** JUnit (one testcase per step and assertion; `not_checked` becomes a skipped test with a message,
   outcome unknown becomes an error) and JSON (stable schema in `api-contracts`, versioned).
5. **Publish** `--publish` posts a redacted summary to the existing CI-token endpoint; the token comes from
   `BHRAMASTRA_CI_TOKEN`, never an argument (shell history). Reuse the existing endpoint style; add an RPC only if
   nothing fits, with a migration and tests.
6. **Templates** in `docs/Workbench/ci/azure-pipelines.yml` and `github-actions.yml`, tested by a script that parses
   them (lint) and a doc showing minimal use, secrets and artifacts.
7. **Approval in CI:** the CLI refuses a pack whose suites are not marked approved at the pinned revision unless
   `--allow-unapproved` (prints a loud warning; off by default).

## Slices

1. Contracts: pack manifest and report schemas with tests.
2. Pack writer/reader and the credential checker; round-trip tests with plan 03's exporters.
3. CLI skeleton with argument parsing, exit codes and `--help`; table-driven exit code tests.
4. Run path using the suite runner (plan 12 gives it; if not merged, build a minimal in-process loop that plan 12 later
   replaces behind the same port) against the fixture server.
5. JUnit and JSON writers, validated against the JUnit schema.
6. Publish path with a CI token.
7. Templates and docs; a CI smoke job in `.github/workflows/` (new job, a person reviews workflow changes).

## Acceptance

- Given a pack with a failing assertion, then exit code 1 and a JUnit file marking that testcase failed.
- Given a missing secret, then exit 2 before any request is sent.
- Given a pack file containing a bearer token, then `pack check` fails and names the file and key.
